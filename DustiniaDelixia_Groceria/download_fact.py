"""
Export the dbt gold fact table to CSV for the public Streamlit dashboard.

Usage:
    # From running ClickHouse (after `dbt build`):
    python download_fact.py
    python download_fact.py --output fact_operational_delivery.csv

    # Offline rebuild directly from raw Olist CSVs using exact Gold SQL contract:
    python download_fact.py --from-raw-csv

Connection values come from environment variables, with local defaults:
    CLICKHOUSE_HOST=localhost
    CLICKHOUSE_NATIVE_PORT=9000
    CLICKHOUSE_USER=default
    CLICKHOUSE_PASSWORD=
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd

DEFAULT_TABLE = os.getenv("FACT_TABLE", "gold.fct_operational_delivery")
BASE_DIR = Path(__file__).resolve().parent


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--table",
        default=DEFAULT_TABLE,
        help=f"ClickHouse table to export (default: {DEFAULT_TABLE})",
    )
    parser.add_argument(
        "--output",
        default=str(BASE_DIR / "fact_operational_delivery.csv"),
        help="Destination CSV path.",
    )
    parser.add_argument(
        "--from-raw-csv",
        action="store_true",
        help="Build the exact gold.fct_operational_delivery schema offline from include/data CSVs.",
    )
    return parser.parse_args()


def _clean_text(series: pd.Series, case: str = "lower", default: str = "unknown") -> pd.Series:
    cleaned = series.fillna("").astype(str).str.strip()
    if case == "lower":
        cleaned = cleaned.str.lower()
    elif case == "upper":
        cleaned = cleaned.str.upper()
    return cleaned.replace("", default)


def _clean_zip(series: pd.Series) -> pd.Series:
    return series.fillna("").astype(str).str.strip().str.replace(r"\.0$", "", regex=True)


def build_from_raw_csv(base_dir: Path) -> pd.DataFrame:
    """Reproduce gold.fct_operational_delivery exactly from raw CSVs + dbt seed."""
    data_dir = base_dir / "include" / "data"
    seed_path = base_dir / "dbt_dustinia" / "seeds" / "category_translation.csv"

    # 1. stg_orders
    orders = pd.read_csv(data_dir / "orders.csv")
    ts_cols = [
        "order_purchase_timestamp",
        "order_approved_at",
        "order_delivered_carrier_date",
        "order_delivered_customer_date",
        "order_estimated_delivery_date",
    ]
    for col in ts_cols:
        orders[col] = pd.to_datetime(orders[col], errors="coerce")
    orders["order_id"] = orders["order_id"].fillna("").astype(str).str.strip()
    orders["customer_id"] = orders["customer_id"].fillna("").astype(str).str.strip()
    orders["order_status"] = orders["order_status"].fillna("").astype(str).str.strip().str.lower()
    orders = orders[
        (orders["order_status"] == "delivered")
        & (orders["order_id"] != "")
        & (orders["customer_id"] != "")
        & orders[ts_cols].notna().all(axis=1)
    ].copy()
    orders = orders.sort_values("order_purchase_timestamp", ascending=False).drop_duplicates(
        subset=["order_id"], keep="first"
    )

    # 2. stg_order_items -> order_items grain aggregation
    items = pd.read_csv(data_dir / "order_items.csv")
    items["order_id"] = items["order_id"].fillna("").astype(str).str.strip()
    items["product_id"] = items["product_id"].fillna("").astype(str).str.strip()
    items["seller_id"] = items["seller_id"].fillna("").astype(str).str.strip()
    items["order_item_id"] = pd.to_numeric(items["order_item_id"], errors="coerce")
    items["price"] = pd.to_numeric(items["price"], errors="coerce").fillna(0.0)
    items["freight_value"] = pd.to_numeric(items["freight_value"], errors="coerce").fillna(0.0)
    items = items[
        (items["order_id"] != "")
        & (items["product_id"] != "")
        & (items["seller_id"] != "")
        & items["order_item_id"].notna()
        & (items["price"] >= 0)
        & (items["freight_value"] >= 0)
    ].copy()
    items["order_item_id"] = items["order_item_id"].astype(int)
    items = items.sort_values(["order_id", "order_item_id"]).drop_duplicates(
        subset=["order_id", "order_item_id"], keep="first"
    )
    first_items = items.drop_duplicates(subset=["order_id"], keep="first")[
        ["order_id", "product_id", "seller_id"]
    ]
    item_totals = (
        items.groupby("order_id", as_index=False)
        .agg(
            item_count=("order_item_id", "count"),
            price=("price", "sum"),
            freight_value=("freight_value", "sum"),
        )
    )
    item_totals["price"] = item_totals["price"].round(2)
    item_totals["freight_value"] = item_totals["freight_value"].round(2)
    order_items = first_items.merge(item_totals, on="order_id", how="inner")

    # 3. stg_order_payments -> order_payments grain aggregation
    payments = pd.read_csv(data_dir / "order_payments.csv")
    payments["order_id"] = payments["order_id"].fillna("").astype(str).str.strip()
    payments["payment_sequential"] = pd.to_numeric(payments["payment_sequential"], errors="coerce")
    payments["payment_type"] = _clean_text(payments["payment_type"], case="lower", default="unknown")
    payments["payment_installments"] = (
        pd.to_numeric(payments["payment_installments"], errors="coerce").fillna(0).astype(int)
    )
    payments["payment_value"] = pd.to_numeric(payments["payment_value"], errors="coerce").fillna(0.0)
    payments = payments[
        (payments["order_id"] != "")
        & payments["payment_sequential"].notna()
        & (payments["payment_value"] >= 0)
    ].copy()
    payments["payment_sequential"] = payments["payment_sequential"].astype(int)
    payments = payments.sort_values(["order_id", "payment_sequential"]).drop_duplicates(
        subset=["order_id", "payment_sequential"], keep="first"
    )
    first_payment = payments.drop_duplicates(subset=["order_id"], keep="first")[
        ["order_id", "payment_type"]
    ]
    payment_totals = (
        payments.groupby("order_id", as_index=False)
        .agg(
            payment_installments=("payment_installments", "max"),
            payment_value=("payment_value", "sum"),
        )
    )
    payment_totals["payment_value"] = payment_totals["payment_value"].round(2)
    order_payments = first_payment.merge(payment_totals, on="order_id", how="inner")

    # 4. stg_order_reviews -> latest valid review per order
    reviews = pd.read_csv(data_dir / "order_reviews.csv")
    reviews["review_id"] = reviews["review_id"].fillna("").astype(str).str.strip()
    reviews["order_id"] = reviews["order_id"].fillna("").astype(str).str.strip()
    reviews["review_score"] = pd.to_numeric(reviews["review_score"], errors="coerce")
    reviews["review_creation_date"] = pd.to_datetime(reviews["review_creation_date"], errors="coerce")
    reviews["review_answer_timestamp"] = pd.to_datetime(
        reviews["review_answer_timestamp"], errors="coerce"
    )
    reviews = reviews[
        (reviews["review_id"] != "")
        & (reviews["order_id"] != "")
        & (reviews["review_score"].between(1, 5))
    ].copy()
    reviews["sort_ts"] = (
        reviews["review_answer_timestamp"]
        .fillna(reviews["review_creation_date"])
        .fillna(pd.Timestamp("1970-01-01"))
    )
    reviews = reviews.sort_values("sort_ts", ascending=False).drop_duplicates(
        subset=["review_id"], keep="first"
    )
    latest_reviews = reviews.sort_values("sort_ts", ascending=False).drop_duplicates(
        subset=["order_id"], keep="first"
    )[["order_id", "review_score"]]

    # 5. stg_customers
    customers = pd.read_csv(data_dir / "customers.csv")
    customers["customer_id"] = customers["customer_id"].fillna("").astype(str).str.strip()
    customers["customer_unique_id"] = (
        customers["customer_unique_id"].fillna("").astype(str).str.strip()
    )
    customers["customer_zip_code_prefix"] = _clean_zip(customers["customer_zip_code_prefix"])
    customers["customer_city"] = _clean_text(customers["customer_city"], case="lower")
    customers["customer_state"] = _clean_text(customers["customer_state"], case="upper")
    customers = customers[customers["customer_id"] != ""].sort_values("customer_id").drop_duplicates(
        subset=["customer_id"], keep="first"
    )

    # 6. stg_sellers
    sellers = pd.read_csv(data_dir / "sellers.csv")
    sellers["seller_id"] = sellers["seller_id"].fillna("").astype(str).str.strip()
    sellers["seller_zip_code_prefix"] = _clean_zip(sellers["seller_zip_code_prefix"])
    sellers["seller_city"] = _clean_text(sellers["seller_city"], case="lower")
    sellers["seller_state"] = _clean_text(sellers["seller_state"], case="upper")
    sellers = sellers[sellers["seller_id"] != ""].sort_values("seller_id").drop_duplicates(
        subset=["seller_id"], keep="first"
    )

    # 7. stg_products + category_translation seed
    products = pd.read_csv(data_dir / "products.csv")
    products["product_id"] = products["product_id"].fillna("").astype(str).str.strip()
    products["product_category_name"] = _clean_text(products["product_category_name"], case="lower")
    products["product_weight_g"] = pd.to_numeric(
        products["product_weight_g"], errors="coerce"
    ).fillna(0.0)
    products = products[products["product_id"] != ""].sort_values("product_id").drop_duplicates(
        subset=["product_id"], keep="first"
    )
    translations = pd.read_csv(seed_path)
    translations["product_category_name"] = _clean_text(
        translations["product_category_name"], case="lower"
    )
    translations["product_category_name_english"] = _clean_text(
        translations["product_category_name_english"], case="lower"
    )
    products = products.merge(translations, on="product_category_name", how="left")
    products["product_category_name_english"] = products["product_category_name_english"].fillna(
        products["product_category_name"]
    )
    products = products[
        ["product_id", "product_category_name", "product_category_name_english", "product_weight_g"]
    ]

    # 8. stg_geolocation (Brazil bounding box)
    geo = pd.read_csv(data_dir / "geolocation.csv")
    geo["geolocation_zip_code_prefix"] = _clean_zip(geo["geolocation_zip_code_prefix"])
    geo["geolocation_lat"] = pd.to_numeric(geo["geolocation_lat"], errors="coerce")
    geo["geolocation_lng"] = pd.to_numeric(geo["geolocation_lng"], errors="coerce")
    geo = geo[
        (geo["geolocation_zip_code_prefix"] != "")
        & geo["geolocation_lat"].between(-33.75, 5.27)
        & geo["geolocation_lng"].between(-73.99, -34.79)
    ]
    geo_agg = (
        geo.groupby("geolocation_zip_code_prefix", as_index=False)
        .agg(customer_lat=("geolocation_lat", "mean"), customer_lng=("geolocation_lng", "mean"))
    )
    geo_agg["customer_lat"] = geo_agg["customer_lat"].round(6)
    geo_agg["customer_lng"] = geo_agg["customer_lng"].round(6)

    # 9. Join all (int_order_sla_calculated -> fct_operational_delivery)
    fact = (
        orders.merge(order_items, on="order_id", how="left")
        .merge(order_payments, on="order_id", how="left")
        .merge(latest_reviews, on="order_id", how="left")
        .merge(customers, on="customer_id", how="left")
        .merge(sellers, on="seller_id", how="left")
        .merge(products, on="product_id", how="left")
        .merge(
            geo_agg,
            left_on="customer_zip_code_prefix",
            right_on="geolocation_zip_code_prefix",
            how="left",
        )
    )

    fact["customer_unique_id"] = (
        fact["customer_unique_id"].fillna("").replace("", np.nan).fillna(fact["customer_id"])
    )
    fact["item_count"] = fact["item_count"].fillna(0).astype(int)
    fact["price"] = fact["price"].fillna(0.0).round(2)
    fact["freight_value"] = fact["freight_value"].fillna(0.0).round(2)
    fact["total_order_value"] = (fact["price"] + fact["freight_value"]).round(2)
    fact["payment_type"] = fact["payment_type"].fillna("unknown")
    fact["payment_installments"] = fact["payment_installments"].fillna(0).astype(int)
    fact["payment_value"] = fact["payment_value"].fillna(0.0).round(2)

    for col in [
        "product_id",
        "product_category_name",
        "product_category_name_english",
        "seller_id",
        "seller_city",
        "seller_state",
        "customer_city",
        "customer_state",
    ]:
        fact[col] = fact[col].fillna("unknown")

    for col in ["seller_zip_code_prefix", "customer_zip_code_prefix"]:
        fact[col] = fact[col].fillna("")
    fact["product_weight_g"] = fact["product_weight_g"].fillna(0.0)

    # SLA calculations (matching ClickHouse dateDiff('second', a, b) / 86400.0)
    raw_approval = (
        fact["order_approved_at"] - fact["order_purchase_timestamp"]
    ).dt.total_seconds() / 86400.0
    raw_processing = (
        fact["order_delivered_carrier_date"] - fact["order_approved_at"]
    ).dt.total_seconds() / 86400.0
    raw_transit = (
        fact["order_delivered_customer_date"] - fact["order_delivered_carrier_date"]
    ).dt.total_seconds() / 86400.0

    fact["approval_time_days"] = np.maximum(raw_approval, 0.0)
    fact["seller_processing_days"] = np.maximum(raw_processing, 0.0)
    fact["carrier_transit_days"] = np.maximum(raw_transit, 0.0)
    fact["actual_delivery_days"] = (
        fact["order_delivered_customer_date"] - fact["order_purchase_timestamp"]
    ).dt.total_seconds() / 86400.0
    fact["delay_days"] = (
        fact["order_delivered_customer_date"] - fact["order_estimated_delivery_date"]
    ).dt.total_seconds() / 86400.0
    fact["is_delayed"] = (fact["delay_days"] > 0).astype(int)
    fact["has_timestamp_anomaly"] = (
        (fact["order_approved_at"] < fact["order_purchase_timestamp"])
        | (fact["order_delivered_carrier_date"] < fact["order_approved_at"])
        | (fact["order_delivered_customer_date"] < fact["order_delivered_carrier_date"])
    ).astype(int)

    fact["order_month"] = (
        fact["order_purchase_timestamp"].dt.to_period("M").dt.to_timestamp().dt.strftime("%Y-%m-%d")
    )
    fact["order_day_of_week"] = fact["order_purchase_timestamp"].dt.dayofweek + 1
    fact["review_score"] = fact["review_score"].astype("Int64")

    ordered_columns = [
        "order_id",
        "customer_id",
        "customer_unique_id",
        "order_status",
        "order_purchase_timestamp",
        "order_approved_at",
        "order_delivered_carrier_date",
        "order_delivered_customer_date",
        "order_estimated_delivery_date",
        "order_month",
        "order_day_of_week",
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
        "payment_type",
        "payment_installments",
        "payment_value",
        "product_id",
        "product_category_name",
        "product_category_name_english",
        "product_weight_g",
        "seller_id",
        "seller_city",
        "seller_state",
        "seller_zip_code_prefix",
        "customer_city",
        "customer_state",
        "customer_zip_code_prefix",
        "customer_lat",
        "customer_lng",
        "review_score",
    ]
    return fact[ordered_columns].sort_values("order_id").reset_index(drop=True)


def main() -> int:
    args = parse_args()

    if args.from_raw_csv:
        frame = build_from_raw_csv(BASE_DIR)
        source_label = "raw CSVs + dbt seed"
    else:
        from clickhouse_driver import Client

        client = Client(
            host=os.getenv("CLICKHOUSE_HOST", "localhost"),
            port=int(os.getenv("CLICKHOUSE_NATIVE_PORT", "9000")),
            user=os.getenv("CLICKHOUSE_USER", "default"),
            password=os.getenv("CLICKHOUSE_PASSWORD", ""),
            database=os.getenv("CLICKHOUSE_DB", "default"),
        )
        try:
            rows, columns = client.execute(
                f"SELECT * FROM {args.table}", with_column_types=True
            )
        except Exception as exc:  # noqa: BLE001 - surface a clear operator message
            print(f"Failed to read {args.table}: {exc}", file=sys.stderr)
            print(
                "Is ClickHouse running and has `dbt build` created the gold layer?\n"
                "Tip: use `--from-raw-csv` to rebuild offline from include/data CSVs.",
                file=sys.stderr,
            )
            return 1
        frame = pd.DataFrame(rows, columns=[column[0] for column in columns])
        source_label = args.table

    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    frame.to_csv(output, index=False, encoding="utf-8")

    print(f"Exported {len(frame):,} rows ({len(frame.columns)} cols) from {source_label} -> {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
