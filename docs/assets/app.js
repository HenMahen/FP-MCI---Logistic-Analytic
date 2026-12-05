/* DustiniaDelixia Groceria — Dashboard & Peta Interaktif Performa Pengiriman */

const COLORS = {
  teal: "#0e7490",
  tealLight: "#38bdf8",
  crimson: "#c2272d",
  orange: "#ea580c",
  amber: "#eab308",
  lime: "#65a30d",
  emerald: "#15803d",
  slate: "#5a7086",
  grid: "#e2e8f0",
  ink: "#0c1b2a",
};

const REGION_ID = {
  ALL: "Seluruh Brazil",
  Northeast: "Timur Laut",
  Southeast: "Tenggara",
  South: "Selatan",
  "Central-West": "Tengah-Barat",
  North: "Utara",
  Other: "Lainnya",
};

const PAYMENT_ID = {
  credit_card: "Kartu Kredit",
  boleto: "Boleto (Transfer Bank)",
  voucher: "Voucher",
  debit_card: "Kartu Debit",
  not_defined: "Tidak Tercatat",
  unknown: "Lainnya",
};

const SEGMENT_ID = {
  one_time: "Pembeli 1 kali",
  repeat: "Pembeli berulang (2–4x)",
  high_frequency: "Pelanggan setia (5+x)",
};

const RISK_META = [
  { key: "critical", label: "Kritis", sub: ">= 30% terlambat (10+ pesanan)", color: COLORS.crimson },
  { key: "high", label: "Tinggi", sub: "20–30% terlambat (10+ pesanan)", color: COLORS.orange },
  { key: "medium", label: "Sedang", sub: "10–20% terlambat (10+ pesanan)", color: "#a16207" },
  { key: "low", label: "Baik", sub: "< 10% terlambat (10+ pesanan)", color: COLORS.emerald },
  { key: "insufficient_data", label: "Volume rendah", sub: "< 10 pesanan terkirim", color: COLORS.slate },
];

const BRAZIL_BOUNDS = [
  [-33.8, -74.0],
  [5.3, -34.8],
];

const state = {
  meta: null,
  slices: [],
  geo: null,
  sellers: [],
  catCust: null,
  activeTab: "network",
  filters: {
    startMonth: "",
    endMonth: "",
    region: "ALL",
    stateCode: "ALL",
    payment: "ALL",
  },
  mapLayers: {
    bubbles: true,
    heat: true,
    corridors: true,
  },
  sellerControls: {
    minOrders: 20,
    search: "",
    risk: "ALL",
    sortBy: "delay_pct",
    sortDir: "desc",
  },
};

const charts = {};
let map = null;
let bubbleLayer = null;
let heatLayer = null;
let corridorLayer = null;

/* Helper Pemformatan */
const fmtInt = (n) => Math.round(n || 0).toLocaleString("id-ID");
const fmtPct = (n, d = 1) => `${Number(n || 0).toFixed(d).replace(".", ",")}%`;
const fmtNum = (n, d = 1) => Number(n || 0).toFixed(d).replace(".", ",");
const fmtBrl = (v) => {
  const n = Number(v || 0);
  if (n >= 1_000_000) return `R$ ${(n / 1_000_000).toFixed(2).replace(".", ",")} jt`;
  if (n >= 1_000) return `R$ ${(n / 1_000).toFixed(1).replace(".", ",")} rb`;
  return `R$ ${Math.round(n).toLocaleString("id-ID")}`;
};

const prettySlug = (s) =>
  String(s || "lainnya")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

const paymentLabel = (p) => PAYMENT_ID[p] || prettySlug(p);
const regionLabel = (r) => REGION_ID[r] || r;
const riskLabel = (k) => RISK_META.find((m) => m.key === k)?.label || k;

function delayColor(rate) {
  if (rate < 5) return COLORS.emerald;
  if (rate < 10) return COLORS.lime;
  if (rate < 15) return COLORS.amber;
  if (rate < 20) return COLORS.orange;
  return COLORS.crimson;
}

function delayStatusLabel(rate) {
  if (rate < 5) return "Sangat baik";
  if (rate < 10) return "Baik";
  if (rate < 15) return "Perlu perhatian";
  if (rate < 20) return "Bermasalah";
  return "Kritis";
}

function monthIndex(ym) {
  return state.meta.months.indexOf(ym);
}

function formatMonthLabel(ym) {
  const [y, m] = ym.split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  return `${names[Number(m) - 1]} ${y}`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getChart(id) {
  const el = document.getElementById(id);
  if (!el) return null;
  if (!charts[id]) {
    charts[id] = echarts.init(el);
  }
  return charts[id];
}

/* Agregasi Kubus Data */
function filterSlices(startMonth, endMonth, region, stateCode, payment) {
  const statesMeta = state.geo.states;
  return state.slices.filter((row) => {
    if (row.m < startMonth || row.m > endMonth) return false;
    if (payment !== "ALL" && row.p !== payment) return false;
    if (stateCode !== "ALL" && row.s !== stateCode) return false;
    if (region !== "ALL") {
      const meta = statesMeta[row.s];
      if (!meta || meta.region !== region) return false;
    }
    return true;
  });
}

function aggregateMetrics(rows) {
  const acc = {
    n: 0,
    d: 0,
    g: 0,
    gd: 0,
    a: 0,
    sp: 0,
    ct: 0,
    ad: 0,
    rs: 0,
    rc: 0,
    ors: 0,
    orc: 0,
    lrs: 0,
    lrc: 0,
    ic: 0,
    bn: [0, 0, 0, 0, 0],
    brc: [0, 0, 0, 0, 0],
    brs: [0, 0, 0, 0, 0],
  };
  for (const r of rows) {
    acc.n += r.n;
    acc.d += r.d;
    acc.g += r.g;
    acc.gd += r.gd;
    acc.a += r.a;
    acc.sp += r.sp;
    acc.ct += r.ct;
    acc.ad += r.ad;
    acc.rs += r.rs;
    acc.rc += r.rc;
    acc.ors += r.ors;
    acc.orc += r.orc;
    acc.lrs += r.lrs;
    acc.lrc += r.lrc;
    acc.ic += r.ic;
    for (let i = 0; i < 5; i++) {
      acc.bn[i] += r.bn[i];
      acc.brc[i] += r.brc[i];
      acc.brs[i] += r.brs[i];
    }
  }
  return acc;
}

function getPreviousPeriodRows() {
  const months = state.meta.months;
  const sIdx = monthIndex(state.filters.startMonth);
  const eIdx = monthIndex(state.filters.endMonth);
  const span = eIdx - sIdx + 1;
  const prevEnd = sIdx - 1;
  const prevStart = prevEnd - span + 1;
  if (prevStart < 0 || prevEnd < 0) return [];
  return filterSlices(
    months[prevStart],
    months[prevEnd],
    state.filters.region,
    state.filters.stateCode,
    state.filters.payment
  );
}

function renderDelta(elId, current, previous, higherIsBetter) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (previous === null || previous === undefined || !Number.isFinite(previous) || previous === 0) {
    el.textContent = "Seluruh periode tersedia";
    el.className = "delta-flat";
    return;
  }
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  const good = higherIsBetter ? pct >= 0 : pct <= 0;
  const arrow = pct > 0 ? "▲" : pct < 0 ? "▼" : "•";
  el.textContent = `${arrow} ${fmtNum(Math.abs(pct))}% vs periode sebelumnya`;
  el.className = good ? "delta-good" : "delta-bad";
}

/* Kurva Bezier untuk Rute Pengiriman */
function buildArcLatLngs(fromLat, fromLng, toLat, toLng, steps = 24) {
  const midLat = (fromLat + toLat) / 2;
  const midLng = (fromLng + toLng) / 2;
  const dx = toLng - fromLng;
  const dy = toLat - fromLat;
  const dist = Math.hypot(dx, dy) || 1;
  const offset = Math.min(4.2, dist * 0.22);
  const ctrlLat = midLat + (-dx / dist) * offset;
  const ctrlLng = midLng + (dy / dist) * offset;

  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const lat = inv * inv * fromLat + 2 * inv * t * ctrlLat + t * t * toLat;
    const lng = inv * inv * fromLng + 2 * inv * t * ctrlLng + t * t * toLng;
    pts.push([lat, lng]);
  }
  return pts;
}

/* Inisialisasi Peta Leaflet (Tanpa API Key) */
function initMap() {
  map = L.map("brazil-map", {
    center: [-14.2, -52.0],
    zoom: 4,
    minZoom: 3,
    maxZoom: 11,
    preferCanvas: true,
    zoomControl: true,
  });

  // Basemap OpenStreetMap 100% gratis & tanpa API key, dengan fallback otomatis ke Esri Light Gray
  let fallbackLoaded = false;
  const osmTiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; Kontributor OpenStreetMap",
    maxZoom: 18,
  });

  osmTiles.on("tileerror", () => {
    if (fallbackLoaded) return;
    fallbackLoaded = true;
    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      {
        attribution: "Tiles &copy; Esri",
        maxZoom: 16,
      }
    ).addTo(map);
  });

  osmTiles.addTo(map);
  map.fitBounds(BRAZIL_BOUNDS, { padding: [16, 16] });

  bubbleLayer = L.layerGroup().addTo(map);
  corridorLayer = L.layerGroup().addTo(map);
  heatLayer = L.heatLayer(state.geo.heatmap, {
    radius: 20,
    blur: 18,
    minOpacity: 0.28,
    maxZoom: 9,
    gradient: {
      0.0: "#15803d",
      0.25: "#65a30d",
      0.45: "#eab308",
      0.68: "#ea580c",
      0.9: "#c2272d",
    },
  }).addTo(map);
}

function updateMap(stateStats, nationalDelay) {
  if (!map) return;

  bubbleLayer.clearLayers();
  for (const st of stateStats) {
    const meta = state.geo.states[st.code];
    if (!meta) continue;
    const color = delayColor(st.delayRate);
    const radius = Math.max(7, Math.min(28, Math.sqrt(st.n) * 0.22));
    const isSelected = state.filters.stateCode === st.code;

    const marker = L.circleMarker([meta.lat, meta.lng], {
      radius: isSelected ? radius + 3 : radius,
      color: isSelected ? COLORS.ink : "#ffffff",
      weight: isSelected ? 3 : 1.5,
      fillColor: color,
      fillOpacity: 0.9,
    });

    const popupHtml = `
      <div class="map-popup">
        <h4 style="border-color:${color}">${escapeHtml(meta.name)} (${st.code})</h4>
        <table>
          <tr><td>Wilayah besar</td><td>${escapeHtml(regionLabel(meta.region))}</td></tr>
          <tr><td>Kondisi</td><td>${delayStatusLabel(st.delayRate)}</td></tr>
          <tr><td>Keterlambatan</td><td style="color:${st.delayRate > nationalDelay ? COLORS.crimson : COLORS.emerald}">${fmtPct(st.delayRate)}</td></tr>
          <tr><td>Rata-rata kirim</td><td>${fmtNum(st.avgDelivery)} hari</td></tr>
          <tr><td>Perjalanan kurir</td><td>${fmtNum(st.avgTransit)} hari</td></tr>
          <tr><td>Rating ulasan</td><td>${st.avgReview !== null ? `${fmtNum(st.avgReview, 2)} / 5` : "—"}</td></tr>
          <tr><td>Total pesanan</td><td>${fmtInt(st.n)}</td></tr>
        </table>
        <button class="map-popup-action" data-select-state="${st.code}">
          ${isSelected ? "Tampilkan semua wilayah" : `Filter dashboard ke ${st.code}`}
        </button>
      </div>
    `;

    marker.bindTooltip(
      `<strong>${escapeHtml(meta.name)} (${st.code})</strong> · Telat ${fmtPct(st.delayRate)} · ${fmtInt(st.n)} pesanan`,
      { direction: "top", offset: [0, -6] }
    );
    marker.bindPopup(popupHtml);

    marker.on("click", () => {
      setTimeout(() => {
        const btn = document.querySelector(`[data-select-state="${st.code}"]`);
        if (btn) {
          btn.addEventListener("click", () => {
            selectStateFilter(state.filters.stateCode === st.code ? "ALL" : st.code);
            map.closePopup();
          });
        }
      }, 20);
    });

    marker.addTo(bubbleLayer);
  }

  corridorLayer.clearLayers();
  const visibleCorridors = state.geo.corridors
    .filter((c) => {
      if (state.filters.stateCode !== "ALL") {
        return c.to === state.filters.stateCode || c.from === state.filters.stateCode;
      }
      if (state.filters.region !== "ALL") {
        const destMeta = state.geo.states[c.to];
        return destMeta && destMeta.region === state.filters.region;
      }
      return c.from !== c.to;
    })
    .slice(0, 15);

  for (const c of visibleCorridors) {
    if (c.from === c.to) continue;
    const pts = buildArcLatLngs(c.from_lat, c.from_lng, c.to_lat, c.to_lng);
    const color = delayColor(c.delay_pct);
    const line = L.polyline(pts, {
      color,
      weight: Math.max(1.8, Math.min(4.5, c.delay_pct / 7)),
      opacity: 0.78,
      dashArray: "6 5",
    });
    line.bindTooltip(
      `<strong>Rute ${c.route}</strong> · Telat ${fmtPct(c.delay_pct)} · Kurir ${fmtNum(c.avg_transit)} hari · ${fmtInt(c.orders)} pesanan`,
      { sticky: true }
    );
    line.addTo(corridorLayer);
  }

  if (state.mapLayers.bubbles) {
    if (!map.hasLayer(bubbleLayer)) map.addLayer(bubbleLayer);
  } else if (map.hasLayer(bubbleLayer)) {
    map.removeLayer(bubbleLayer);
  }

  if (state.mapLayers.heat) {
    if (!map.hasLayer(heatLayer)) map.addLayer(heatLayer);
  } else if (map.hasLayer(heatLayer)) {
    map.removeLayer(heatLayer);
  }

  if (state.mapLayers.corridors) {
    if (!map.hasLayer(corridorLayer)) map.addLayer(corridorLayer);
  } else if (map.hasLayer(corridorLayer)) {
    map.removeLayer(corridorLayer);
  }
}

/* Render Tab 1: Peta & Performa */
function renderNetworkTab() {
  const rows = filterSlices(
    state.filters.startMonth,
    state.filters.endMonth,
    state.filters.region,
    state.filters.stateCode,
    state.filters.payment
  );
  const prevRows = getPreviousPeriodRows();

  const agg = aggregateMetrics(rows);
  const prev = aggregateMetrics(prevRows);

  const hasFilter =
    state.filters.startMonth !== state.meta.months[0] ||
    state.filters.endMonth !== state.meta.months[state.meta.months.length - 1] ||
    state.filters.region !== "ALL" ||
    state.filters.stateCode !== "ALL" ||
    state.filters.payment !== "ALL";

  document.getElementById("reset-filters").hidden = !hasFilter;
  document.getElementById("slice-summary").textContent = `${fmtInt(agg.n)} pesanan tampil`;

  const chipWrap = document.getElementById("active-filter-chip");
  if (state.filters.stateCode !== "ALL") {
    const meta = state.geo.states[state.filters.stateCode];
    chipWrap.innerHTML = `<span class="active-chip">${escapeHtml(meta ? meta.name : state.filters.stateCode)} <button type="button" id="clear-state-chip" aria-label="Hapus filter wilayah">&times;</button></span>`;
    document.getElementById("clear-state-chip").addEventListener("click", () => selectStateFilter("ALL"));
  } else {
    chipWrap.innerHTML = "";
  }

  if (agg.n === 0) {
    document.getElementById("kpi-ontime").textContent = "—";
    document.getElementById("kpi-delay").textContent = "—";
    document.getElementById("kpi-lead").textContent = "—";
    document.getElementById("kpi-gmv").textContent = "—";
    return;
  }

  const delayRate = (agg.d / agg.n) * 100;
  const onTimeRate = 100 - delayRate;
  const avgDelivery = agg.ad / agg.n;
  const avgApproval = agg.a / agg.n;
  const avgProcessing = agg.sp / agg.n;
  const avgTransit = agg.ct / agg.n;
  const stageSum = avgApproval + avgProcessing + avgTransit;
  const transitShare = stageSum > 0 ? (avgTransit / stageSum) * 100 : 0;

  const prevDelay = prev.n > 0 ? (prev.d / prev.n) * 100 : null;
  const prevOnTime = prev.n > 0 ? 100 - prevDelay : null;
  const prevDelivery = prev.n > 0 ? prev.ad / prev.n : null;
  const prevGmvDelayed = prev.n > 0 ? prev.gd : null;

  document.getElementById("kpi-ontime").innerHTML = `${fmtNum(onTimeRate)}<span class="kpi-unit">%</span>`;
  document.getElementById("kpi-orders-count").textContent = `${fmtInt(agg.n)} terkirim`;
  renderDelta("kpi-ontime-delta", onTimeRate, prevOnTime, true);

  document.getElementById("kpi-delay").innerHTML = `${fmtNum(delayRate)}<span class="kpi-unit">%</span>`;
  document.getElementById("kpi-delayed-count").textContent = `${fmtInt(agg.d)} terlambat`;
  renderDelta("kpi-delay-delta", delayRate, prevDelay, false);

  document.getElementById("kpi-lead").innerHTML = `${fmtNum(avgDelivery)}<span class="kpi-unit">hari</span>`;
  document.getElementById("kpi-transit-share").textContent = `${Math.round(transitShare)}% di kurir`;
  renderDelta("kpi-lead-delta", avgDelivery, prevDelivery, false);

  document.getElementById("kpi-gmv").textContent = fmtBrl(agg.gd);
  document.getElementById("kpi-total-gmv").textContent = `dari total ${fmtBrl(agg.g)}`;
  renderDelta("kpi-gmv-delta", agg.gd, prevGmvDelayed, false);

  const mapRows = filterSlices(
    state.filters.startMonth,
    state.filters.endMonth,
    state.filters.region,
    "ALL",
    state.filters.payment
  );
  const byState = new Map();
  for (const r of mapRows) {
    let entry = byState.get(r.s);
    if (!entry) {
      entry = { code: r.s, n: 0, d: 0, ad: 0, ct: 0, rs: 0, rc: 0 };
      byState.set(r.s, entry);
    }
    entry.n += r.n;
    entry.d += r.d;
    entry.ad += r.ad;
    entry.ct += r.ct;
    entry.rs += r.rs;
    entry.rc += r.rc;
  }
  const stateStats = Array.from(byState.values())
    .map((e) => ({
      ...e,
      delayRate: (e.d / e.n) * 100,
      avgDelivery: e.ad / e.n,
      avgTransit: e.ct / e.n,
      avgReview: e.rc > 0 ? e.rs / e.rc : null,
    }))
    .sort((a, b) => b.delayRate - a.delayRate);

  updateMap(stateStats, delayRate);

  // Temuan Utama
  document.getElementById("sig-transit").textContent = fmtPct(transitShare);
  document.getElementById("sig-transit-note").textContent = `${fmtNum(avgTransit, 2)} hari kurir vs ${fmtNum(avgProcessing, 2)} hari penjual`;

  const onTimeRev = agg.orc > 0 ? agg.ors / agg.orc : null;
  const lateRev = agg.lrc > 0 ? agg.lrs / agg.lrc : null;
  if (onTimeRev !== null && lateRev !== null) {
    document.getElementById("sig-review-gap").textContent = `-${fmtNum(onTimeRev - lateRev, 2)} poin`;
    document.getElementById("sig-review-note").textContent = `${fmtNum(onTimeRev, 2)} tepat waktu vs ${fmtNum(lateRev, 2)} terlambat`;
  } else {
    document.getElementById("sig-review-gap").textContent = "—";
    document.getElementById("sig-review-note").textContent = "Perlu data ulasan tepat waktu & terlambat";
  }

  const qualifyingStates = stateStats.filter((s) => s.n >= 100);
  if (qualifyingStates.length > 0) {
    const worst = qualifyingStates[0];
    const worstMeta = state.geo.states[worst.code];
    document.getElementById("sig-worst-state").textContent = worst.code;
    document.getElementById("sig-worst-note").textContent = `${worstMeta ? worstMeta.name : worst.code} · ${fmtPct(worst.delayRate)} (${fmtInt(worst.n)})`;
  } else {
    document.getElementById("sig-worst-state").textContent = "—";
    document.getElementById("sig-worst-note").textContent = "Belum ada wilayah >= 100 pesanan";
  }
  const criticalCount = stateStats.filter((s) => s.delayRate >= 20).length;
  document.getElementById("sig-critical-states").textContent = `${criticalCount} dari ${stateStats.length}`;

  // Peringkat 8 wilayah teratas
  const rankEl = document.getElementById("state-rank-list");
  const maxRate = Math.max(25, stateStats[0]?.delayRate || 25);
  rankEl.innerHTML = stateStats
    .slice(0, 8)
    .map((s) => {
      const col = delayColor(s.delayRate);
      const selected = state.filters.stateCode === s.code ? "selected" : "";
      const width = Math.min(100, (s.delayRate / maxRate) * 100);
      return `
        <button class="state-rank-row ${selected}" data-rank-state="${s.code}" type="button">
          <span class="state-code">${s.code}</span>
          <span class="state-bar-wrap"><span class="state-bar-fill" style="width:${width.toFixed(1)}%; background:${col}"></span></span>
          <span class="state-pct" style="color:${col}">${fmtPct(s.delayRate)}</span>
          <span class="state-orders">${fmtInt(s.n)}</span>
        </button>
      `;
    })
    .join("");

  rankEl.querySelectorAll("[data-rank-state]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = btn.dataset.rankState;
      const next = state.filters.stateCode === code ? "ALL" : code;
      selectStateFilter(next);
      if (next !== "ALL" && state.geo.states[next] && map) {
        map.flyTo([state.geo.states[next].lat, state.geo.states[next].lng], 6, { duration: 0.6 });
      } else if (map) {
        map.fitBounds(BRAZIL_BOUNDS, { padding: [16, 16] });
      }
    });
  });

  // Grafik 1: Tren Keterlambatan per Bulan
  const byMonth = new Map();
  for (const r of rows) {
    let e = byMonth.get(r.m);
    if (!e) {
      e = { m: r.m, n: 0, d: 0 };
      byMonth.set(r.m, e);
    }
    e.n += r.n;
    e.d += r.d;
  }
  const monthly = Array.from(byMonth.values())
    .filter((e) => e.n >= 20)
    .sort((a, b) => a.m.localeCompare(b.m));

  const chMonthly = getChart("chart-monthly");
  chMonthly.setOption({
    grid: { left: 46, right: 20, top: 28, bottom: 32 },
    tooltip: {
      trigger: "axis",
      formatter: (params) => {
        const p = params[0];
        const rec = monthly[p.dataIndex];
        return `<strong>${formatMonthLabel(rec.m)}</strong><br/>Keterlambatan: <b>${fmtPct(p.value, 2)}</b><br/>Pesanan terkirim: ${fmtInt(rec.n)}<br/>Pesanan terlambat: ${fmtInt(rec.d)}`;
      },
    },
    xAxis: {
      type: "category",
      data: monthly.map((e) => formatMonthLabel(e.m)),
      axisLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    yAxis: {
      type: "value",
      name: "%",
      nameTextStyle: { color: COLORS.slate },
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    series: [
      {
        type: "line",
        smooth: 0.25,
        symbolSize: 6,
        data: monthly.map((e) => Number(((e.d / e.n) * 100).toFixed(2))),
        lineStyle: { color: COLORS.teal, width: 2.5 },
        itemStyle: { color: COLORS.teal, borderColor: "#ffffff", borderWidth: 1.5 },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: "rgba(14, 116, 144, 0.20)" },
            { offset: 1, color: "rgba(14, 116, 144, 0.01)" },
          ]),
        },
        markLine: {
          silent: true,
          symbol: "none",
          lineStyle: { type: "dashed", color: COLORS.slate },
          label: { formatter: `Rata-rata ${fmtPct(delayRate)}`, position: "insideEndTop", color: COLORS.slate, fontSize: 11 },
          data: [{ yAxis: Number(delayRate.toFixed(2)) }],
        },
      },
    ],
  });

  // Grafik 2: Rincian Tahap Pengiriman
  const stages = [
    { name: "Persetujuan bayar", days: avgApproval, color: COLORS.teal },
    { name: "Proses penjual", days: avgProcessing, color: COLORS.orange },
    { name: "Perjalanan kurir", days: avgTransit, color: COLORS.crimson },
  ];
  const chStages = getChart("chart-stages");
  chStages.setOption({
    grid: { left: 132, right: 98, top: 18, bottom: 28 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params) => {
        const p = params[0];
        const pct = stageSum > 0 ? (p.value / stageSum) * 100 : 0;
        return `<strong>${p.name}</strong><br/>Rata-rata: <b>${fmtNum(p.value, 2)} hari</b> (${fmtPct(pct)})`;
      },
    },
    xAxis: {
      type: "value",
      name: "Hari",
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: stages.map((s) => s.name),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLORS.ink, fontWeight: 600, fontSize: 12 },
    },
    series: [
      {
        type: "bar",
        barWidth: 28,
        data: stages.map((s) => ({
          value: Number(s.days.toFixed(2)),
          itemStyle: { color: s.color, borderRadius: [0, 6, 6, 0] },
        })),
        label: {
          show: true,
          position: "right",
          formatter: (p) => {
            const pct = stageSum > 0 ? (p.value / stageSum) * 100 : 0;
            return `${fmtNum(p.value, 2)} hr (${Math.round(pct)}%)`;
          },
          color: COLORS.ink,
          fontFamily: "IBM Plex Mono",
          fontSize: 11.5,
        },
      },
    ],
  });

  // Grafik 3: Rating berdasarkan Lama Keterlambatan
  const bucketLabels = ["Tepat waktu", "Telat 1–3 hr", "Telat 4–7 hr", "Telat 8–14 hr", "Telat >14 hr"];
  const bucketColors = [COLORS.emerald, COLORS.lime, COLORS.amber, COLORS.orange, COLORS.crimson];
  const bucketAvg = agg.brc.map((cnt, i) => (cnt > 0 ? Number((agg.brs[i] / cnt).toFixed(2)) : 0));

  const chBuckets = getChart("chart-review-buckets");
  chBuckets.setOption({
    grid: { left: 42, right: 16, top: 24, bottom: 32 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params) => {
        const i = params[0].dataIndex;
        return `<strong>${bucketLabels[i]}</strong><br/>Rata-rata rating: <b>${fmtNum(bucketAvg[i], 2)} / 5,0</b><br/>Jumlah pesanan: ${fmtInt(agg.bn[i])}`;
      },
    },
    xAxis: {
      type: "category",
      data: bucketLabels,
      axisLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.ink, fontSize: 11.5, fontWeight: 500 },
    },
    yAxis: {
      type: "value",
      min: 0,
      max: 5.3,
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    series: [
      {
        type: "bar",
        barWidth: 38,
        data: bucketAvg.map((v, i) => ({
          value: v,
          itemStyle: { color: bucketColors[i], borderRadius: [6, 6, 0, 0] },
        })),
        label: {
          show: true,
          position: "top",
          formatter: (p) => (p.value > 0 ? fmtNum(p.value, 2) : "—"),
          color: COLORS.ink,
          fontFamily: "IBM Plex Mono",
          fontSize: 11.5,
        },
      },
    ],
  });

  // Grafik 4: Lama Persetujuan Pembayaran (Jam)
  const byPay = new Map();
  for (const r of rows) {
    let e = byPay.get(r.p);
    if (!e) {
      e = { p: r.p, n: 0, d: 0, a: 0 };
      byPay.set(r.p, e);
    }
    e.n += r.n;
    e.d += r.d;
    e.a += r.a;
  }
  const payments = Array.from(byPay.values())
    .filter((e) => e.n >= 20)
    .map((e) => ({
      ...e,
      hours: (e.a / e.n) * 24,
      delayRate: (e.d / e.n) * 100,
    }))
    .sort((a, b) => b.hours - a.hours);

  const chPay = getChart("chart-payments");
  chPay.setOption({
    grid: { left: 152, right: 64, top: 18, bottom: 28 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params) => {
        const rec = payments[params[0].dataIndex];
        return `<strong>${paymentLabel(rec.p)}</strong><br/>Rata-rata persetujuan: <b>${fmtNum(rec.hours)} jam</b><br/>Pesanan: ${fmtInt(rec.n)}<br/>Keterlambatan: ${fmtPct(rec.delayRate)}`;
      },
    },
    xAxis: {
      type: "value",
      name: "Jam",
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: payments.map((e) => paymentLabel(e.p)),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLORS.ink, fontWeight: 600, fontSize: 12 },
    },
    series: [
      {
        type: "bar",
        barWidth: 24,
        data: payments.map((e) => ({
          value: Number(e.hours.toFixed(1)),
          itemStyle: {
            color: e.p === "boleto" ? COLORS.orange : COLORS.teal,
            borderRadius: [0, 6, 6, 0],
          },
        })),
        label: {
          show: true,
          position: "right",
          formatter: (p) => `${fmtNum(p.value)} jam`,
          color: COLORS.ink,
          fontFamily: "IBM Plex Mono",
          fontSize: 11.5,
        },
      },
    ],
  });

  if (state.activeTab === "corridors") {
    renderRegionChart(rows, delayRate);
  }
}

/* Render Tab 2: Penjual */
function renderSellersTab() {
  if (!state.sellers.length) return;

  const counts = {};
  for (const s of state.sellers) {
    counts[s.risk] = (counts[s.risk] || 0) + 1;
  }
  const strip = document.getElementById("seller-risk-strip");
  strip.innerHTML = RISK_META.map((m) => {
    const active = state.sellerControls.risk === m.key ? "active" : "";
    return `
      <button class="risk-card ${active}" data-risk-filter="${m.key}" type="button">
        <div class="risk-card-title" style="color:${m.color}">${m.label}</div>
        <div class="risk-card-count">${fmtInt(counts[m.key] || 0)}</div>
        <div class="risk-card-sub">${m.sub}</div>
      </button>
    `;
  }).join("");

  strip.querySelectorAll("[data-risk-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.riskFilter;
      state.sellerControls.risk = state.sellerControls.risk === k ? "ALL" : k;
      renderSellersTab();
    });
  });

  const q = state.sellerControls.search.trim().toLowerCase();
  const minOrders = state.sellerControls.minOrders;
  const riskFilter = state.sellerControls.risk;

  const filtered = state.sellers.filter((s) => {
    if (s.orders < minOrders) return false;
    if (riskFilter !== "ALL" && s.risk !== riskFilter) return false;
    if (q && !(s.id.toLowerCase().includes(q) || s.city.toLowerCase().includes(q) || s.state.toLowerCase().includes(q))) {
      return false;
    }
    return true;
  });

  document.getElementById("seller-count-label").textContent = `${fmtInt(filtered.length)} penjual tampil`;

  const top12 = [...filtered].sort((a, b) => b.delay_pct - a.delay_pct).slice(0, 12);
  const chTop = getChart("chart-top-sellers");
  chTop.setOption({
    grid: { left: 84, right: 58, top: 16, bottom: 28 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params) => {
        const s = top12[params[0].dataIndex];
        return `<strong>Penjual ${s.id.slice(0, 8)}</strong> (${s.state})<br/>Keterlambatan: <b>${fmtPct(s.delay_pct)}</b><br/>Pesanan: ${fmtInt(s.orders)} (${fmtInt(s.delayed)} terlambat)<br/>Proses rata-rata: ${fmtNum(s.proc_d)} hari`;
      },
    },
    xAxis: {
      type: "value",
      name: "%",
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: top12.map((s) => s.id.slice(0, 8)),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLORS.ink, fontFamily: "IBM Plex Mono", fontSize: 11 },
    },
    series: [
      {
        type: "bar",
        barWidth: 18,
        data: top12.map((s) => ({
          value: s.delay_pct,
          itemStyle: { color: delayColor(s.delay_pct), borderRadius: [0, 5, 5, 0] },
        })),
        label: {
          show: true,
          position: "right",
          formatter: (p) => fmtPct(p.value),
          color: COLORS.ink,
          fontFamily: "IBM Plex Mono",
          fontSize: 11,
        },
      },
    ],
  });

  const riskColorMap = Object.fromEntries(RISK_META.map((m) => [m.key, m.color]));
  const median = (arr) => {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const medProc = median(filtered.map((s) => s.proc_d));
  const medDelay = median(filtered.map((s) => s.delay_pct));

  const chScatter = getChart("chart-seller-scatter");
  chScatter.setOption({
    grid: { left: 48, right: 20, top: 24, bottom: 38 },
    tooltip: {
      trigger: "item",
      formatter: (p) => {
        const s = p.data.raw;
        return `<strong>Penjual ${s.id.slice(0, 10)}</strong> (${prettySlug(s.city)}, ${s.state})<br/>Lama proses: <b>${fmtNum(s.proc_d)} hari</b><br/>Keterlambatan: <b>${fmtPct(s.delay_pct)}</b><br/>Pesanan: ${fmtInt(s.orders)} · Pendapatan: ${fmtBrl(s.gmv)}`;
      },
    },
    xAxis: {
      type: "value",
      name: "Rata-rata proses penjual (hari)",
      nameLocation: "middle",
      nameGap: 24,
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    yAxis: {
      type: "value",
      name: "Telat %",
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    series: [
      {
        type: "scatter",
        data: filtered.map((s) => ({
          value: [s.proc_d, s.delay_pct],
          symbolSize: Math.max(7, Math.min(28, Math.sqrt(s.orders) * 1.15)),
          itemStyle: { color: riskColorMap[s.risk] || COLORS.teal, opacity: 0.78 },
          raw: s,
        })),
        markLine: {
          silent: true,
          symbol: "none",
          lineStyle: { type: "dashed", color: COLORS.slate },
          label: { color: COLORS.slate, fontSize: 10.5 },
          data: [
            { xAxis: Number(medProc.toFixed(2)), label: { formatter: `Median ${fmtNum(medProc)} hr` } },
            { yAxis: Number(medDelay.toFixed(2)), label: { formatter: `Median ${fmtPct(medDelay)}` } },
          ],
        },
      },
    ],
  });

  const { sortBy, sortDir } = state.sellerControls;
  const sorted = [...filtered].sort((a, b) => {
    const av = a[sortBy] ?? -1;
    const bv = b[sortBy] ?? -1;
    return sortDir === "asc" ? av - bv : bv - av;
  });

  const tbody = document.getElementById("seller-table-body");
  tbody.innerHTML = sorted
    .slice(0, 150)
    .map((s) => {
      const col = delayColor(s.delay_pct);
      return `
        <tr>
          <td class="mono" title="${escapeHtml(s.id)}">${escapeHtml(s.id.slice(0, 10))}…</td>
          <td>${escapeHtml(prettySlug(s.city))}</td>
          <td class="mono">${escapeHtml(s.state)}</td>
          <td class="num">${fmtInt(s.orders)}</td>
          <td class="num">${fmtInt(s.delayed)}</td>
          <td class="num">
            <span class="delay-cell">
              <span class="mini-progress"><span style="width:${Math.min(100, s.delay_pct)}%; background:${col}"></span></span>
              <span>${fmtPct(s.delay_pct)}</span>
            </span>
          </td>
          <td class="num">${fmtNum(s.proc_d)}</td>
          <td class="num">${fmtNum(s.transit_d)}</td>
          <td class="num">${s.rev !== null ? fmtNum(s.rev, 2) : "—"}</td>
          <td class="num">${fmtBrl(s.gmv)}</td>
          <td><span class="badge badge-${s.risk}">${escapeHtml(riskLabel(s.risk))}</span></td>
        </tr>
      `;
    })
    .join("");
}

/* Render Tab 3: Rute & Kategori */
function renderRegionChart(rows, periodAvgDelay) {
  const byRegion = new Map();
  for (const r of rows) {
    const meta = state.geo.states[r.s];
    const reg = meta ? meta.region : "Other";
    let e = byRegion.get(reg);
    if (!e) {
      e = { reg, n: 0, d: 0 };
      byRegion.set(reg, e);
    }
    e.n += r.n;
    e.d += r.d;
  }
  const regs = Array.from(byRegion.values())
    .map((e) => ({ ...e, delayRate: (e.d / e.n) * 100 }))
    .sort((a, b) => b.delayRate - a.delayRate);

  const chReg = getChart("chart-regions");
  chReg.setOption({
    grid: { left: 46, right: 18, top: 28, bottom: 36 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params) => {
        const rec = regs[params[0].dataIndex];
        return `<strong>${regionLabel(rec.reg)}</strong><br/>Keterlambatan: <b>${fmtPct(rec.delayRate)}</b><br/>Pesanan terkirim: ${fmtInt(rec.n)}`;
      },
    },
    xAxis: {
      type: "category",
      data: regs.map((r) => regionLabel(r.reg)),
      axisLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.ink, fontSize: 11.5 },
    },
    yAxis: {
      type: "value",
      name: "%",
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    series: [
      {
        type: "bar",
        barWidth: 36,
        data: regs.map((r) => ({
          value: Number(r.delayRate.toFixed(2)),
          itemStyle: { color: delayColor(r.delayRate), borderRadius: [6, 6, 0, 0] },
        })),
        label: {
          show: true,
          position: "top",
          formatter: (p) => fmtPct(p.value),
          color: COLORS.ink,
          fontFamily: "IBM Plex Mono",
          fontSize: 11.5,
        },
        markLine: {
          silent: true,
          symbol: "none",
          lineStyle: { type: "dashed", color: COLORS.slate },
          label: { formatter: `Rata-rata ${fmtPct(periodAvgDelay)}`, position: "insideEndTop", color: COLORS.slate, fontSize: 11 },
          data: [{ yAxis: Number(periodAvgDelay.toFixed(2)) }],
        },
      },
    ],
  });
}

function renderCorridorsTab() {
  if (!state.catCust) return;

  const topCorridors = state.geo.corridors.slice(0, 12);
  const chCor = getChart("chart-corridors");
  chCor.setOption({
    grid: { left: 82, right: 112, top: 16, bottom: 28 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params) => {
        const c = topCorridors[params[0].dataIndex];
        return `<strong>Rute ${c.route}</strong><br/>Keterlambatan: <b>${fmtPct(c.delay_pct)}</b><br/>Kurir: ${fmtNum(c.avg_transit)} hari · Total: ${fmtNum(c.avg_delivery)} hari<br/>Pesanan: ${fmtInt(c.orders)} · Nilai: ${fmtBrl(c.gmv)}`;
      },
    },
    xAxis: {
      type: "value",
      name: "%",
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: topCorridors.map((c) => c.route),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLORS.ink, fontFamily: "IBM Plex Mono", fontWeight: 600, fontSize: 11.5 },
    },
    series: [
      {
        type: "bar",
        barWidth: 20,
        data: topCorridors.map((c) => ({
          value: c.delay_pct,
          itemStyle: { color: delayColor(c.delay_pct), borderRadius: [0, 5, 5, 0] },
        })),
        label: {
          show: true,
          position: "right",
          formatter: (p) => {
            const c = topCorridors[p.dataIndex];
            return `${fmtPct(c.delay_pct)} (${Math.round(c.avg_transit)} hr)`;
          },
          color: COLORS.ink,
          fontFamily: "IBM Plex Mono",
          fontSize: 11,
        },
      },
    ],
  });

  const rows = filterSlices(
    state.filters.startMonth,
    state.filters.endMonth,
    "ALL",
    "ALL",
    state.filters.payment
  );
  const agg = aggregateMetrics(rows);
  renderRegionChart(rows, agg.n > 0 ? (agg.d / agg.n) * 100 : 0);

  const topCats = state.catCust.categories.filter((c) => c.orders >= 100).slice(0, 15);
  const chCat = getChart("chart-categories");
  chCat.setOption({
    grid: { left: 175, right: 58, top: 14, bottom: 28 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params) => {
        const c = topCats[params[0].dataIndex];
        return `<strong>${prettySlug(c.category)}</strong><br/>Keterlambatan: <b>${fmtPct(c.delay_pct)}</b><br/>Rata-rata kirim: ${fmtNum(c.avg_delivery)} hari<br/>Pesanan: ${fmtInt(c.orders)} · Rating: ${c.avg_review !== null ? fmtNum(c.avg_review, 2) : "—"}`;
      },
    },
    xAxis: {
      type: "value",
      name: "%",
      splitLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.slate, fontSize: 11 },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: topCats.map((c) => prettySlug(c.category)),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLORS.ink, fontSize: 11.5 },
    },
    series: [
      {
        type: "bar",
        barWidth: 16,
        data: topCats.map((c) => ({
          value: c.delay_pct,
          itemStyle: { color: delayColor(c.delay_pct), borderRadius: [0, 4, 4, 0] },
        })),
        label: {
          show: true,
          position: "right",
          formatter: (p) => fmtPct(p.value),
          color: COLORS.ink,
          fontFamily: "IBM Plex Mono",
          fontSize: 11,
        },
      },
    ],
  });

  const dow = state.catCust.day_of_week;
  const chDow = getChart("chart-dow");
  chDow.setOption({
    grid: { left: 56, right: 48, top: 30, bottom: 32 },
    tooltip: { trigger: "axis" },
    legend: { top: 0, textStyle: { color: COLORS.slate, fontSize: 11.5 } },
    xAxis: {
      type: "category",
      data: dow.map((d) => d.label),
      axisLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.ink, fontSize: 12 },
    },
    yAxis: [
      {
        type: "value",
        name: "Pesanan",
        splitLine: { lineStyle: { color: COLORS.grid } },
        axisLabel: { color: COLORS.slate, fontSize: 11 },
      },
      {
        type: "value",
        name: "Telat %",
        min: 0,
        max: 12,
        splitLine: { show: false },
        axisLabel: { color: COLORS.crimson, fontSize: 11, formatter: "{value}%" },
      },
    ],
    series: [
      {
        name: "Pesanan terkirim",
        type: "bar",
        barWidth: 26,
        data: dow.map((d) => d.orders),
        itemStyle: { color: "#cbd5e1", borderRadius: [5, 5, 0, 0] },
      },
      {
        name: "Keterlambatan %",
        type: "line",
        yAxisIndex: 1,
        smooth: 0.25,
        symbolSize: 7,
        data: dow.map((d) => d.delay_pct),
        lineStyle: { color: COLORS.crimson, width: 2.5 },
        itemStyle: { color: COLORS.crimson },
      },
    ],
  });
}

/* Render Tab 4: Pelanggan */
function renderCustomersTab() {
  if (!state.catCust || !state.meta) return;
  const cs = state.catCust.customer_summary;

  document.getElementById("customer-kpis").innerHTML = `
    <article class="kpi-card">
      <span class="kpi-label">Total pembeli unik</span>
      <div class="kpi-value">${fmtInt(cs.unique_buyers)}</div>
      <div class="kpi-foot"><span>Dari ${fmtInt(state.meta.total_orders)} pesanan terkirim</span></div>
    </article>
    <article class="kpi-card">
      <span class="kpi-label">Pembeli berulang (2+ pesanan)</span>
      <div class="kpi-value">${fmtInt(cs.repeat_buyers)}</div>
      <div class="kpi-foot"><span class="delta-good">${fmtPct(cs.repeat_rate_pct, 2)} melakukan pembelian ulang</span></div>
    </article>
    <article class="kpi-card">
      <span class="kpi-label">Pesanan lebih dari 1 barang</span>
      <div class="kpi-value">${fmtInt(cs.multi_item_orders)}</div>
      <div class="kpi-foot"><span>Rata-rata ${fmtNum(cs.avg_items_per_order, 2)} barang per pesanan</span></div>
    </article>
    <article class="kpi-card">
      <span class="kpi-label">Rata-rata nilai pesanan</span>
      <div class="kpi-value">${fmtBrl(cs.avg_order_value)}</div>
      <div class="kpi-foot"><span>Total harga barang + ongkos kirim</span></div>
    </article>
  `;

  const segs = state.catCust.customer_segments;
  document.getElementById("customer-seg-body").innerHTML = segs
    .map(
      (s) => `
      <tr>
        <td><strong>${escapeHtml(SEGMENT_ID[s.key] || s.label)}</strong></td>
        <td class="num">${fmtInt(s.buyers)}</td>
        <td class="num">${fmtInt(s.orders)}</td>
        <td class="num">${fmtBrl(s.avg_spend)}</td>
        <td class="num">${fmtPct(s.delay_pct)}</td>
        <td class="num">${fmtNum(s.avg_delivery)} hari</td>
        <td class="num">${s.avg_review !== null ? `${fmtNum(s.avg_review, 2)} / 5` : "—"}</td>
        <td class="num">${Math.round(s.avg_lifetime_days)} hari</td>
      </tr>
    `
    )
    .join("");

  const chCust = getChart("chart-customers");
  chCust.setOption({
    grid: { left: 56, right: 48, top: 32, bottom: 32 },
    tooltip: { trigger: "axis" },
    legend: { top: 0, textStyle: { color: COLORS.slate, fontSize: 11.5 } },
    xAxis: {
      type: "category",
      data: segs.map((s) => (SEGMENT_ID[s.key] || s.label).split(" (")[0]),
      axisLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.ink, fontSize: 11.5 },
    },
    yAxis: [
      {
        type: "value",
        name: "Belanja (R$)",
        splitLine: { lineStyle: { color: COLORS.grid } },
        axisLabel: { color: COLORS.slate, fontSize: 11 },
      },
      {
        type: "value",
        name: "Rating",
        min: 0,
        max: 5,
        splitLine: { show: false },
        axisLabel: { color: COLORS.emerald, fontSize: 11 },
      },
    ],
    series: [
      {
        name: "Rata-rata belanja (R$)",
        type: "bar",
        barWidth: 34,
        data: segs.map((s) => s.avg_spend),
        itemStyle: { color: COLORS.teal, borderRadius: [6, 6, 0, 0] },
      },
      {
        name: "Rata-rata rating",
        type: "line",
        yAxisIndex: 1,
        symbolSize: 8,
        data: segs.map((s) => s.avg_review),
        lineStyle: { color: COLORS.emerald, width: 2.5 },
        itemStyle: { color: COLORS.emerald },
      },
    ],
  });

  // 10 Wilayah dengan Pembeli Unik Terbanyak
  const topStates = state.catCust.top_customer_states || [];
  const chCustStates = getChart("chart-customer-states");
  chCustStates.setOption({
    grid: { left: 64, right: 56, top: 34, bottom: 36 },
    tooltip: {
      trigger: "axis",
      formatter: (params) => {
        const rec = topStates[params[0].dataIndex];
        return `<strong>${escapeHtml(rec.name)} (${rec.state})</strong><br/>Pembeli unik: <b>${fmtInt(rec.buyers)}</b><br/>Pembeli berulang: ${fmtInt(rec.repeat_buyers)} (${fmtPct(rec.repeat_rate_pct, 2)})<br/>Keterlambatan: <b>${fmtPct(rec.delay_pct)}</b><br/>Rata-rata belanja: ${fmtBrl(rec.avg_spend)} · Rating: ${rec.avg_review !== null ? fmtNum(rec.avg_review, 2) : "—"}`;
      },
    },
    legend: { top: 0, textStyle: { color: COLORS.slate, fontSize: 11.5 } },
    xAxis: {
      type: "category",
      data: topStates.map((s) => `${s.name} (${s.state})`),
      axisLine: { lineStyle: { color: COLORS.grid } },
      axisLabel: { color: COLORS.ink, fontSize: 11, rotate: 16 },
    },
    yAxis: [
      {
        type: "value",
        name: "Pembeli unik",
        splitLine: { lineStyle: { color: COLORS.grid } },
        axisLabel: { color: COLORS.slate, fontSize: 11 },
      },
      {
        type: "value",
        name: "Telat %",
        min: 0,
        max: 25,
        splitLine: { show: false },
        axisLabel: { color: COLORS.crimson, fontSize: 11, formatter: "{value}%" },
      },
    ],
    series: [
      {
        name: "Jumlah pembeli unik",
        type: "bar",
        barWidth: 32,
        data: topStates.map((s) => s.buyers),
        itemStyle: { color: COLORS.teal, borderRadius: [6, 6, 0, 0] },
      },
      {
        name: "Tingkat keterlambatan %",
        type: "line",
        yAxisIndex: 1,
        smooth: 0.25,
        symbolSize: 8,
        data: topStates.map((s) => s.delay_pct),
        lineStyle: { color: COLORS.crimson, width: 2.5 },
        itemStyle: { color: COLORS.crimson },
      },
    ],
  });
}

/* Filter Wiring */
function selectStateFilter(code) {
  state.filters.stateCode = code;
  document.getElementById("state-select").value = code;
  renderNetworkTab();
}

function populateFilters() {
  const startSel = document.getElementById("start-month");
  const endSel = document.getElementById("end-month");
  const months = state.meta.months;

  const opts = months.map((m) => `<option value="${m}">${formatMonthLabel(m)}</option>`).join("");
  startSel.innerHTML = opts;
  endSel.innerHTML = opts;
  state.filters.startMonth = months[0];
  state.filters.endMonth = months[months.length - 1];
  startSel.value = state.filters.startMonth;
  endSel.value = state.filters.endMonth;

  const stateSel = document.getElementById("state-select");
  stateSel.innerHTML =
    `<option value="ALL">Semua negara bagian</option>` +
    state.meta.states
      .map((code) => {
        const m = state.geo.states[code];
        return `<option value="${code}">${code} — ${escapeHtml(m ? m.name : code)}</option>`;
      })
      .join("");

  const paySel = document.getElementById("payment-select");
  paySel.innerHTML =
    `<option value="ALL">Semua metode</option>` +
    state.meta.payments.map((p) => `<option value="${p}">${escapeHtml(paymentLabel(p))}</option>`).join("");

  startSel.addEventListener("change", () => {
    state.filters.startMonth = startSel.value;
    if (state.filters.startMonth > state.filters.endMonth) {
      state.filters.endMonth = state.filters.startMonth;
      endSel.value = state.filters.endMonth;
    }
    renderNetworkTab();
  });

  endSel.addEventListener("change", () => {
    state.filters.endMonth = endSel.value;
    if (state.filters.endMonth < state.filters.startMonth) {
      state.filters.startMonth = state.filters.endMonth;
      startSel.value = state.filters.startMonth;
    }
    renderNetworkTab();
  });

  stateSel.addEventListener("change", () => {
    selectStateFilter(stateSel.value);
    if (stateSel.value !== "ALL" && state.geo.states[stateSel.value] && map) {
      const m = state.geo.states[stateSel.value];
      map.flyTo([m.lat, m.lng], 6, { duration: 0.6 });
    } else if (map) {
      map.fitBounds(BRAZIL_BOUNDS, { padding: [16, 16] });
    }
  });

  paySel.addEventListener("change", () => {
    state.filters.payment = paySel.value;
    renderNetworkTab();
  });

  document.querySelectorAll("#region-pills .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#region-pills .pill-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.filters.region = btn.dataset.region;
      state.filters.stateCode = "ALL";
      stateSel.value = "ALL";
      renderNetworkTab();
    });
  });

  document.getElementById("reset-filters").addEventListener("click", () => {
    state.filters = {
      startMonth: months[0],
      endMonth: months[months.length - 1],
      region: "ALL",
      stateCode: "ALL",
      payment: "ALL",
    };
    startSel.value = state.filters.startMonth;
    endSel.value = state.filters.endMonth;
    stateSel.value = "ALL";
    paySel.value = "ALL";
    document.querySelectorAll("#region-pills .pill-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.region === "ALL");
    });
    if (map) map.fitBounds(BRAZIL_BOUNDS, { padding: [16, 16] });
    renderNetworkTab();
  });
}

/* Navigasi Tab & Kontrol */
function wireControls() {
  document.querySelectorAll(".nav-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.tab;
      state.activeTab = target;
      document.querySelectorAll(".nav-tab").forEach((t) => {
        const active = t === tab;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".tab-panel").forEach((p) => {
        p.classList.toggle("active", p.id === `tab-${target}`);
      });

      if (target === "network") {
        setTimeout(() => map && map.invalidateSize(), 50);
        renderNetworkTab();
      } else if (target === "sellers") {
        renderSellersTab();
      } else if (target === "corridors") {
        renderCorridorsTab();
      } else if (target === "customers") {
        renderCustomersTab();
      }

      Object.values(charts).forEach((ch) => ch && ch.resize());
    });
  });

  const bindLayer = (id, key) => {
    const btn = document.getElementById(id);
    btn.addEventListener("click", () => {
      state.mapLayers[key] = !state.mapLayers[key];
      btn.classList.toggle("active", state.mapLayers[key]);
      renderNetworkTab();
    });
  };
  bindLayer("toggle-bubbles", "bubbles");
  bindLayer("toggle-heat", "heat");
  bindLayer("toggle-corridors", "corridors");

  const slider = document.getElementById("seller-min-orders");
  slider.addEventListener("input", () => {
    state.sellerControls.minOrders = Number(slider.value);
    document.getElementById("seller-min-orders-val").textContent = `${slider.value}+`;
    renderSellersTab();
  });

  document.getElementById("seller-search").addEventListener("input", (e) => {
    state.sellerControls.search = e.target.value;
    renderSellersTab();
  });

  document.querySelectorAll("#seller-table th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const col = th.dataset.sort;
      if (state.sellerControls.sortBy === col) {
        state.sellerControls.sortDir = state.sellerControls.sortDir === "desc" ? "asc" : "desc";
      } else {
        state.sellerControls.sortBy = col;
        state.sellerControls.sortDir = "desc";
      }
      renderSellersTab();
    });
  });

  window.addEventListener("resize", () => {
    Object.values(charts).forEach((ch) => ch && ch.resize());
    if (map) map.invalidateSize();
  });
}

/* Inisialisasi Standalone (Langsung jalan di file:// maupun Vercel tanpa Python) */
function bootstrap() {
  const bundle = window.__DASHBOARD_DATA__;
  if (!bundle) {
    document.getElementById("slice-summary").textContent = "Data dashboard tidak ditemukan";
    return;
  }

  state.meta = bundle.meta;
  state.slices = bundle.slices;
  state.geo = bundle.geo;
  state.sellers = bundle.sellers;
  state.catCust = bundle.catCust;

  document.getElementById("footer-meta").textContent =
    `${fmtInt(state.meta.total_orders)} pesanan · ${fmtInt(state.meta.unique_buyers)} pembeli unik · Diperbarui ${state.meta.generated_at.slice(0, 10)}`;

  initMap();
  populateFilters();
  wireControls();
  renderNetworkTab();
}

document.addEventListener("DOMContentLoaded", bootstrap);
