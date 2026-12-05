"""
build_web_data.py — Build compact pre-aggregated JSON payloads for the Vercel web portal.

Reads `gold.fct_operational_delivery` (from ClickHouse with `--from-clickhouse`,
or from `fact_operational_delivery.csv` by default) and writes fast static JSON
bundles into `docs/data/`:

    docs/data/meta.json                  — bounds, dimensions, live quality checks
    docs/data/slices.json                — additive (month, state, payment) cube
    docs/data/geo.json                   — state centroids, city heatmap, logistics corridors
    docs/data/sellers.json               — seller accountability table (dim_sellers grain)
    docs/data/categories_customers.json  — English categories, dim_customers segments, DOW

Usage:
    python DustiniaDelixia_Groceria/build_web_data.py
    python DustiniaDelixia_Groceria/build_web_data.py --from-clickhouse
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent
DEFAULT_CSV = BASE_DIR / "fact_operational_delivery.csv"
DEFAULT_OUT_DIR = REPO_ROOT / "docs" / "data"

STATE_META = {
    "AC": ("Acre", "North"),
    "AL": ("Alagoas", "Northeast"),
    "AP": ("Amapá", "North"),
    "AM": ("Amazonas", "North"),
    "BA": ("Bahia", "Northeast"),
    "CE": ("Ceará", "Northeast"),
    "DF": ("Distrito Federal", "Central-West"),
    "ES": ("Espírito Santo", "Southeast"),
    "GO": ("Goiás", "Central-West"),
    "MA": ("Maranhão", "Northeast"),
    "MT": ("Mato Grosso", "Central-West"),
    "MS": ("Mato Grosso do Sul", "Central-West"),
    "MG": ("Minas Gerais", "Southeast"),
    "PA": ("Pará", "North"),
    "PB": ("Paraíba", "Northeast"),
    "PR": ("Paraná", "South"),
    "PE": ("Pernambuco", "Northeast"),
    "PI": ("Piauí", "Northeast"),
    "RJ": ("Rio de Janeiro", "Southeast"),
    "RN": ("Rio Grande do Norte", "Northeast"),
    "RS": ("Rio Grande do Sul", "South"),
    "RO": ("Rondônia", "North"),
    "RR": ("Roraima", "North"),
    "SC": ("Santa Catarina", "South"),
    "SP": ("São Paulo", "Southeast"),
    "SE": ("Sergipe", "Northeast"),
    "TO": ("Tocantins", "North"),
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--csv",
        default=str(DEFAULT_CSV),
        help=f"Input Gold mart CSV path (default: {DEFAULT_CSV})",
    )
    parser.add_argument(
        "--from-clickhouse",
        action="store_true",
        help="Read directly from ClickHouse `gold.fct_operational_delivery` instead of CSV.",
    )
    parser.add_argument(
        "--output-dir",
        default=str(DEFAULT_OUT_DIR),
        help=f"Directory for JSON payloads (default: {DEFAULT_OUT_DIR})",
    )
    return parser.parse_args()


def load_fact_frame(args: argparse.Namespace) -> pd.DataFrame:
    if args.from_clickhouse:
        from clickhouse_driver import Client

        table = os.getenv("FACT_TABLE", "gold.fct_operational_delivery")
        client = Client(
            host=os.getenv("CLICKHOUSE_HOST", "localhost"),
            port=int(os.getenv("CLICKHOUSE_NATIVE_PORT", "9000")),
            user=os.getenv("CLICKHOUSE_USER", "default"),
            password=os.getenv("CLICKHOUSE_PASSWORD", ""),
            database=os.getenv("CLICKHOUSE_DB", "default"),
        )
        rows, cols = client.execute(f"SELECT * FROM {table}", with_column_types=True)
        frame = pd.DataFrame(rows, columns=[c[0] for c in cols])
    else:
        csv_path = Path(args.csv)
        if not csv_path.exists():
            raise FileNotFoundError(
                f"{csv_path} not found. Run `python DustiniaDelixia_Groceria/download_fact.py --from-raw-csv` first."
            )
        frame = pd.read_csv(csv_path)

    frame["order_purchase_timestamp"] = pd.to_datetime(
        frame["order_purchase_timestamp"], errors="coerce"
    )
    frame = frame.dropna(subset=["order_purchase_timestamp"]).copy()
    frame["ym"] = frame["order_purchase_timestamp"].dt.strftime("%Y-%m")

    numeric_cols = [
        "approval_time_days",
        "seller_processing_days",
        "carrier_transit_days",
        "actual_delivery_days",
        "delay_days",
        "is_delayed",
        "has_timestamp_anomaly",
        "item_count",
        "price",
        "freight_value",
        "total_order_value",
        "payment_installments",
        "payment_value",
        "customer_lat",
        "customer_lng",
        "review_score",
        "order_day_of_week",
    ]
    for col in numeric_cols:
        if col in frame.columns:
            frame[col] = pd.to_numeric(frame[col], errors="coerce")

    frame["is_delayed"] = frame["is_delayed"].fillna(0).astype(int)
    frame["has_timestamp_anomaly"] = frame["has_timestamp_anomaly"].fillna(0).astype(int)
    frame["item_count"] = frame["item_count"].fillna(1).astype(int)
    frame["total_order_value"] = frame["total_order_value"].fillna(
        frame["price"].fillna(0) + frame["freight_value"].fillna(0)
    )
    frame["customer_state"] = frame["customer_state"].fillna("unknown").astype(str)
    frame["seller_state"] = frame["seller_state"].fillna("unknown").astype(str)
    frame["payment_type"] = frame["payment_type"].fillna("unknown").astype(str)
    frame["product_category_name_english"] = (
        frame["product_category_name_english"].fillna("unknown").astype(str)
    )
    frame["customer_unique_id"] = frame["customer_unique_id"].fillna(frame["customer_id"]).astype(str)
    return frame


def build_quality_checks(df: pd.DataFrame) -> list[dict[str, object]]:
    dup_orders = int(df["order_id"].duplicated().sum())
    null_cust = int(df["customer_unique_id"].isna().sum())
    neg_sla = int(
        (
            (df["approval_time_days"] < 0)
            | (df["seller_processing_days"] < 0)
            | (df["carrier_transit_days"] < 0)
            | (df["actual_delivery_days"] < 0)
        ).sum()
    )
    bad_delay_flag = int(
        (
            ((df["delay_days"] > 0) & (df["is_delayed"] != 1))
            | ((df["delay_days"] <= 0) & (df["is_delayed"] != 0))
        ).sum()
    )
    valid_reviews = df["review_score"].dropna()
    bad_reviews = int((~valid_reviews.isin([1, 2, 3, 4, 5])).sum())
    null_categories = int(df["product_category_name_english"].isna().sum())
    ts_anomalies = int(df["has_timestamp_anomaly"].sum())

    return [
        {
            "check": "Unique fact grain (order_id)",
            "status": "PASS" if dup_orders == 0 else "FAIL",
            "detail": f"{dup_orders:,} duplicates",
        },
        {
            "check": "Non-null customer_unique_id",
            "status": "PASS" if null_cust == 0 else "FAIL",
            "detail": f"{null_cust:,} nulls",
        },
        {
            "check": "Non-negative SLA durations",
            "status": "PASS" if neg_sla == 0 else "FAIL",
            "detail": f"{neg_sla:,} violations",
        },
        {
            "check": "Delay flag matches delay_days",
            "status": "PASS" if bad_delay_flag == 0 else "FAIL",
            "detail": f"{bad_delay_flag:,} mismatches",
        },
        {
            "check": "Review scores within 1–5",
            "status": "PASS" if bad_reviews == 0 else "FAIL",
            "detail": f"{bad_reviews:,} out of range",
        },
        {
            "check": "English product categories populated",
            "status": "PASS" if null_categories == 0 else "FAIL",
            "detail": f"{null_categories:,} nulls",
        },
        {
            "check": "Raw timestamp chronology (warn)",
            "status": "WARN" if ts_anomalies > 0 else "PASS",
            "detail": f"{ts_anomalies:,} clipped ({ts_anomalies / len(df) * 100:.2f}%)",
        },
    ]


def build_slices(df: pd.DataFrame) -> list[dict[str, object]]:
    """Build additive (month, state, payment_type) cube for instant exact client filtering."""
    work = df.copy()
    work["gmv_delayed"] = np.where(work["is_delayed"] == 1, work["total_order_value"], 0.0)
    work["has_rev"] = work["review_score"].notna().astype(int)
    work["rev_val"] = work["review_score"].fillna(0.0)
    work["ot_rev_cnt"] = ((work["is_delayed"] == 0) & work["review_score"].notna()).astype(int)
    work["ot_rev_sum"] = np.where(work["ot_rev_cnt"] == 1, work["rev_val"], 0.0)
    work["lt_rev_cnt"] = ((work["is_delayed"] == 1) & work["review_score"].notna()).astype(int)
    work["lt_rev_sum"] = np.where(work["lt_rev_cnt"] == 1, work["rev_val"], 0.0)

    bucket_idx = np.select(
        [
            work["delay_days"] <= 0,
            work["delay_days"] <= 3,
            work["delay_days"] <= 7,
            work["delay_days"] <= 14,
        ],
        [0, 1, 2, 3],
        default=4,
    )
    for b in range(5):
        mask = bucket_idx == b
        work[f"b{b}_n"] = mask.astype(int)
        work[f"b{b}_rc"] = (mask & work["review_score"].notna()).astype(int)
        work[f"b{b}_rs"] = np.where(mask & work["review_score"].notna(), work["rev_val"], 0.0)

    agg_dict: dict[str, tuple[str, str]] = {
        "n": ("order_id", "count"),
        "d": ("is_delayed", "sum"),
        "g": ("total_order_value", "sum"),
        "gd": ("gmv_delayed", "sum"),
        "a": ("approval_time_days", "sum"),
        "sp": ("seller_processing_days", "sum"),
        "ct": ("carrier_transit_days", "sum"),
        "ad": ("actual_delivery_days", "sum"),
        "rs": ("rev_val", "sum"),
        "rc": ("has_rev", "sum"),
        "ors": ("ot_rev_sum", "sum"),
        "orc": ("ot_rev_cnt", "sum"),
        "lrs": ("lt_rev_sum", "sum"),
        "lrc": ("lt_rev_cnt", "sum"),
        "ic": ("item_count", "sum"),
    }
    for b in range(5):
        agg_dict[f"b{b}_n"] = (f"b{b}_n", "sum")
        agg_dict[f"b{b}_rc"] = (f"b{b}_rc", "sum")
        agg_dict[f"b{b}_rs"] = (f"b{b}_rs", "sum")

    grouped = work.groupby(["ym", "customer_state", "payment_type"], as_index=False).agg(**agg_dict)

    records: list[dict[str, object]] = []
    for row in grouped.itertuples(index=False):
        records.append(
            {
                "m": row.ym,
                "s": row.customer_state,
                "p": row.payment_type,
                "n": int(row.n),
                "d": int(row.d),
                "g": round(float(row.g), 2),
                "gd": round(float(row.gd), 2),
                "a": round(float(row.a), 3),
                "sp": round(float(row.sp), 3),
                "ct": round(float(row.ct), 3),
                "ad": round(float(row.ad), 3),
                "rs": int(round(float(row.rs))),
                "rc": int(row.rc),
                "ors": int(round(float(row.ors))),
                "orc": int(row.orc),
                "lrs": int(round(float(row.lrs))),
                "lrc": int(row.lrc),
                "ic": int(row.ic),
                "bn": [int(getattr(row, f"b{b}_n")) for b in range(5)],
                "brc": [int(getattr(row, f"b{b}_rc")) for b in range(5)],
                "brs": [int(round(float(getattr(row, f"b{b}_rs")))) for b in range(5)],
            }
        )
    return records


def build_geo(df: pd.DataFrame) -> dict[str, object]:
    geo_valid = df.dropna(subset=["customer_lat", "customer_lng"])
    state_coords = (
        geo_valid.groupby("customer_state", as_index=False)
        .agg(lat=("customer_lat", "mean"), lng=("customer_lng", "mean"))
    )
    states: dict[str, dict[str, object]] = {}
    for row in state_coords.itertuples(index=False):
        code = row.customer_state
        name, region = STATE_META.get(code, (code, "Other"))
        states[code] = {
            "name": name,
            "region": region,
            "lat": round(float(row.lat), 4),
            "lng": round(float(row.lng), 4),
        }

    # City-level heatmap points (orders >= 5, rounded to 2-3 decimals for compact payload)
    city_agg = (
        geo_valid.groupby(["customer_state", "customer_city"], as_index=False)
        .agg(
            lat=("customer_lat", "mean"),
            lng=("customer_lng", "mean"),
            orders=("order_id", "count"),
            delay_rate=("is_delayed", "mean"),
        )
        .query("orders >= 5")
    )
    heatmap = [
        [
            round(float(r.lat), 3),
            round(float(r.lng), 3),
            round(float(r.delay_rate), 3),
        ]
        for r in city_agg.itertuples(index=False)
    ]

    # Origin -> destination corridors (50+ orders)
    corridors_df = (
        df.groupby(["seller_state", "customer_state"], as_index=False)
        .agg(
            orders=("order_id", "count"),
            delayed=("is_delayed", "sum"),
            delay_pct=("is_delayed", lambda s: s.mean() * 100),
            avg_transit=("carrier_transit_days", "mean"),
            avg_delivery=("actual_delivery_days", "mean"),
            avg_review=("review_score", "mean"),
            gmv=("total_order_value", "sum"),
        )
        .query("orders >= 50")
        .sort_values("delay_pct", ascending=False)
    )
    corridors: list[dict[str, object]] = []
    for r in corridors_df.itertuples(index=False):
        orig = states.get(r.seller_state)
        dest = states.get(r.customer_state)
        if not orig or not dest:
            continue
        corridors.append(
            {
                "from": r.seller_state,
                "to": r.customer_state,
                "route": f"{r.seller_state} → {r.customer_state}",
                "from_lat": orig["lat"],
                "from_lng": orig["lng"],
                "to_lat": dest["lat"],
                "to_lng": dest["lng"],
                "orders": int(r.orders),
                "delayed": int(r.delayed),
                "delay_pct": round(float(r.delay_pct), 2),
                "avg_transit": round(float(r.avg_transit), 2),
                "avg_delivery": round(float(r.avg_delivery), 2),
                "avg_review": round(float(r.avg_review), 2) if pd.notna(r.avg_review) else None,
                "gmv": round(float(r.gmv), 2),
            }
        )

    return {"states": states, "heatmap": heatmap, "corridors": corridors}


def build_sellers(df: pd.DataFrame) -> list[dict[str, object]]:
    sellers = (
        df.groupby(["seller_id", "seller_city", "seller_state"], as_index=False)
        .agg(
            orders=("order_id", "count"),
            delayed=("is_delayed", "sum"),
            delay_pct=("is_delayed", lambda s: s.mean() * 100),
            proc_d=("seller_processing_days", "mean"),
            transit_d=("carrier_transit_days", "mean"),
            deliv_d=("actual_delivery_days", "mean"),
            rev=("review_score", "mean"),
            gmv=("total_order_value", "sum"),
        )
        .sort_values(["delay_pct", "orders"], ascending=[False, False])
    )
    sellers["risk"] = np.select(
        [
            sellers["orders"] < 10,
            sellers["delay_pct"] >= 30,
            sellers["delay_pct"] >= 20,
            sellers["delay_pct"] >= 10,
        ],
        ["insufficient_data", "critical", "high", "medium"],
        default="low",
    )

    records: list[dict[str, object]] = []
    for r in sellers.itertuples(index=False):
        records.append(
            {
                "id": r.seller_id,
                "city": r.seller_city,
                "state": r.seller_state,
                "orders": int(r.orders),
                "delayed": int(r.delayed),
                "delay_pct": round(float(r.delay_pct), 2),
                "proc_d": round(float(r.proc_d), 2),
                "transit_d": round(float(r.transit_d), 2),
                "deliv_d": round(float(r.deliv_d), 2),
                "rev": round(float(r.rev), 2) if pd.notna(r.rev) else None,
                "gmv": round(float(r.gmv), 2),
                "risk": r.risk,
            }
        )
    return records


def build_categories_and_customers(df: pd.DataFrame) -> dict[str, object]:
    cats = (
        df.groupby("product_category_name_english", as_index=False)
        .agg(
            orders=("order_id", "count"),
            delayed=("is_delayed", "sum"),
            delay_pct=("is_delayed", lambda s: s.mean() * 100),
            avg_delivery=("actual_delivery_days", "mean"),
            avg_transit=("carrier_transit_days", "mean"),
            avg_review=("review_score", "mean"),
            gmv=("total_order_value", "sum"),
        )
        .query("orders >= 20")
        .sort_values("delay_pct", ascending=False)
    )
    categories = [
        {
            "category": r.product_category_name_english,
            "orders": int(r.orders),
            "delayed": int(r.delayed),
            "delay_pct": round(float(r.delay_pct), 2),
            "avg_delivery": round(float(r.avg_delivery), 2),
            "avg_transit": round(float(r.avg_transit), 2),
            "avg_review": round(float(r.avg_review), 2) if pd.notna(r.avg_review) else None,
            "gmv": round(float(r.gmv), 2),
        }
        for r in cats.itertuples(index=False)
    ]

    # True dim_customers grain: customer_unique_id
    cust = (
        df.groupby("customer_unique_id", as_index=False)
        .agg(
            total_orders=("order_id", "count"),
            delayed_orders=("is_delayed", "sum"),
            avg_delivery_days=("actual_delivery_days", "mean"),
            avg_review_score=("review_score", "mean"),
            total_spend=("total_order_value", "sum"),
            first_order_at=("order_purchase_timestamp", "min"),
            last_order_at=("order_purchase_timestamp", "max"),
        )
    )
    cust["lifetime_days"] = (cust["last_order_at"] - cust["first_order_at"]).dt.days
    cust["delay_rate_pct"] = cust["delayed_orders"] / cust["total_orders"] * 100
    cust["segment"] = np.select(
        [cust["total_orders"] >= 5, cust["total_orders"] >= 2],
        ["high_frequency", "repeat"],
        default="one_time",
    )

    seg_order = ["one_time", "repeat", "high_frequency"]
    seg_labels = {
        "one_time": "One-time (1 order)",
        "repeat": "Repeat (2–4 orders)",
        "high_frequency": "High frequency (5+ orders)",
    }
    seg_agg = (
        cust.groupby("segment", as_index=False)
        .agg(
            buyers=("customer_unique_id", "count"),
            orders=("total_orders", "sum"),
            avg_spend=("total_spend", "mean"),
            delay_pct=("delay_rate_pct", "mean"),
            avg_delivery=("avg_delivery_days", "mean"),
            avg_review=("avg_review_score", "mean"),
            avg_lifetime_days=("lifetime_days", "mean"),
        )
    )
    seg_map = {r.segment: r for r in seg_agg.itertuples(index=False)}
    customer_segments = []
    for key in seg_order:
        r = seg_map.get(key)
        if not r:
            continue
        customer_segments.append(
            {
                "key": key,
                "label": seg_labels[key],
                "buyers": int(r.buyers),
                "orders": int(r.orders),
                "avg_spend": round(float(r.avg_spend), 2),
                "delay_pct": round(float(r.delay_pct), 2),
                "avg_delivery": round(float(r.avg_delivery), 2),
                "avg_review": round(float(r.avg_review), 2) if pd.notna(r.avg_review) else None,
                "avg_lifetime_days": round(float(r.avg_lifetime_days), 1),
            }
        )

    dow_names = {1: "Sen", 2: "Sel", 3: "Rab", 4: "Kam", 5: "Jum", 6: "Sab", 7: "Min"}
    dow_df = (
        df.groupby("order_day_of_week", as_index=False)
        .agg(
            orders=("order_id", "count"),
            delay_pct=("is_delayed", lambda s: s.mean() * 100),
            avg_delivery=("actual_delivery_days", "mean"),
        )
        .sort_values("order_day_of_week")
    )
    day_of_week = [
        {
            "dow": int(r.order_day_of_week),
            "label": dow_names.get(int(r.order_day_of_week), str(r.order_day_of_week)),
            "orders": int(r.orders),
            "delay_pct": round(float(r.delay_pct), 2),
            "avg_delivery": round(float(r.avg_delivery), 2),
        }
        for r in dow_df.itertuples(index=False)
    ]

    # Top 10 states by unique buyers for the Pelanggan tab
    buyer_state = (
        df.sort_values("order_purchase_timestamp")
        .drop_duplicates(subset=["customer_unique_id"], keep="last")[
            ["customer_unique_id", "customer_state"]
        ]
    )
    cust_with_state = cust.merge(buyer_state, on="customer_unique_id", how="left")
    cust_states_df = (
        cust_with_state.groupby("customer_state", as_index=False)
        .agg(
            buyers=("customer_unique_id", "count"),
            repeat_buyers=("total_orders", lambda s: int((s >= 2).sum())),
            avg_spend=("total_spend", "mean"),
            delay_pct=("delay_rate_pct", "mean"),
            avg_review=("avg_review_score", "mean"),
        )
        .sort_values("buyers", ascending=False)
        .head(10)
    )
    top_customer_states = [
        {
            "state": r.customer_state,
            "name": STATE_META.get(r.customer_state, (r.customer_state, "Other"))[0],
            "buyers": int(r.buyers),
            "repeat_buyers": int(r.repeat_buyers),
            "repeat_rate_pct": round(float(r.repeat_buyers / r.buyers * 100), 2) if r.buyers else 0.0,
            "avg_spend": round(float(r.avg_spend), 2),
            "delay_pct": round(float(r.delay_pct), 2),
            "avg_review": round(float(r.avg_review), 2) if pd.notna(r.avg_review) else None,
        }
        for r in cust_states_df.itertuples(index=False)
    ]

    return {
        "categories": categories,
        "customer_summary": {
            "unique_buyers": int(len(cust)),
            "repeat_buyers": int((cust["total_orders"] >= 2).sum()),
            "repeat_rate_pct": round(float((cust["total_orders"] >= 2).mean() * 100), 2),
            "avg_items_per_order": round(float(df["item_count"].mean()), 2),
            "multi_item_orders": int((df["item_count"] > 1).sum()),
            "avg_order_value": round(float(df["total_order_value"].mean()), 2),
        },
        "customer_segments": customer_segments,
        "top_customer_states": top_customer_states,
        "day_of_week": day_of_week,
    }


def write_json(path: Path, payload: object) -> int:
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return path.stat().st_size


def main() -> int:
    args = parse_args()
    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    df = load_fact_frame(args)
    months = sorted(df["ym"].unique().tolist())
    payments = sorted(df["payment_type"].unique().tolist())
    states = sorted(df["customer_state"].unique().tolist())

    meta = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "gold.fct_operational_delivery",
        "total_orders": int(len(df)),
        "unique_buyers": int(df["customer_unique_id"].nunique()),
        "unique_sellers": int(df["seller_id"].nunique()),
        "total_states": int(df["customer_state"].nunique()),
        "min_date": df["order_purchase_timestamp"].min().strftime("%Y-%m-%d"),
        "max_date": df["order_purchase_timestamp"].max().strftime("%Y-%m-%d"),
        "months": months,
        "payments": payments,
        "states": states,
        "regions": ["Northeast", "Southeast", "South", "Central-West", "North"],
        "quality_checks": build_quality_checks(df),
    }

    bundle = {
        "meta": meta,
        "slices": build_slices(df),
        "geo": build_geo(df),
        "sellers": build_sellers(df),
        "catCust": build_categories_and_customers(df),
    }

    bundle_path = out_dir / "bundle.js"
    bundle_text = "window.__DASHBOARD_DATA__=" + json.dumps(
        bundle, ensure_ascii=False, separators=(",", ":")
    ) + ";\n"
    bundle_path.write_text(bundle_text, encoding="utf-8")
    size = bundle_path.stat().st_size
    print(f"[OK] {bundle_path.name:<28} {size / 1024:>7.1f} KB ({len(df):,} orders)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
