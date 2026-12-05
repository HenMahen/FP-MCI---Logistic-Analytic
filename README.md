# DustiniaDelixia Groceria — Modern Analytics Engineering & Delivery SLA Platform

[![CI](https://github.com/Mahendra-TC24/FP-MCI---Logistic-Analytic/actions/workflows/ci.yml/badge.svg)](https://github.com/Mahendra-TC24/FP-MCI---Logistic-Analytic/actions/workflows/ci.yml)
[![Deploy Docs](https://github.com/Mahendra-TC24/FP-MCI---Logistic-Analytic/actions/workflows/deploy_docs.yml/badge.svg)](https://github.com/Mahendra-TC24/FP-MCI---Logistic-Analytic/actions/workflows/deploy_docs.yml)
![dbt](https://img.shields.io/badge/dbt-clickhouse-FF694B?logo=dbt&logoColor=white)
![ClickHouse](<https://img.shields.io/badge/ClickHouse-24.8%20OLAP-FEEB33?logo=clickhouse&logoColor=black>)
![Airflow](<https://img.shields.io/badge/Apache%20Airflow-2.10.5-017CEE?logo=apacheairflow&logoColor=white>)
![Leaflet](<https://img.shields.io/badge/Leaflet-Geospatial%20Map-199900?logo=leaflet&logoColor=white>)
![ECharts](<https://img.shields.io/badge/Apache%20ECharts-Analytics%20UI-AA344D?logo=apacheecharts&logoColor=white>)
![Vercel](<https://img.shields.io/badge/Deploy-Vercel%20%7C%20GitHub%20Pages-000000?logo=vercel&logoColor=white>)

An end-to-end **Analytics Engineering & Business Intelligence platform** designed to identify and eliminate operational delivery bottlenecks across a Brazilian e-commerce logistics network (96,455 delivered orders).

Built with **Apache Airflow** (orchestration), **ClickHouse** (columnar OLAP warehouse), **dbt** (Medallion transformation, seeds & data quality contracts), and a **unified static Web Dashboard + Interactive Map** (**Leaflet.js + Apache ECharts**) deployed directly to **Vercel** and **GitHub Pages**.

---

## Live Demo (Vercel)

| Platform                                  | Deskripsi                                             | Link                                                                                      |
| :---------------------------------------- | :---------------------------------------------------- | :---------------------------------------------------------------------------------------- |
| **Web Dashboard & Peta Interaktif** | Dashboard analitik + peta sebaran pengiriman Brazil  | **[Live App di Vercel](https://logistic-analytics-h2kqxix9c-mahen11.vercel.app/)**  |

---

## Web Dashboard & Peta Interaktif (Vercel & GitHub Pages)

Satu web portal statis berbahasa Indonesia (`docs/`, dengan data terpaket mandiri di `docs/data/bundle.js` ~1 MB) yang langsung berjalan di **Vercel**, **GitHub Pages**, maupun dibuka langsung di browser (`docs/index.html`) tanpa perlu server Python dan tanpa API key peta:

- **Peta & Performa:** Ringkasan KPI dengan perbandingan periode sebelumnya, peta Brazil berbasis OpenStreetMap (titik negara bagian, peta panas kota, dan 15 rute paling terlambat dengan *click-to-filter* dua arah), tren bulanan, rincian durasi per tahap pengiriman, dampak keterlambatan terhadap rating, dan lama persetujuan pembayaran (*boleto* vs *kartu kredit*).
- **Penjual:** Kartu kategori risiko berbasis volume, filter minimal pesanan, pencarian penjual, scatter *lama proses vs keterlambatan*, dan tabel performa penjual yang bisa diurutkan.
- **Rute & Kategori:** 12 rute asal → tujuan paling sering terlambat, perbandingan 5 wilayah besar Brazil, 15 kategori produk paling sering terlambat, serta pola harian.
- **Pelanggan:** Analisis pembeli unik, pembeli berulang (`dim_customers` pada `customer_unique_id`), perbandingan belanja & rating per segmen, dan 10 wilayah dengan basis pelanggan terbanyak.

---

## Modern ELT & Medallion Architecture

```mermaid
flowchart TD
    subgraph INGESTION["1. Ingestion (Apache Airflow)"]
        CSV["Raw Olist CSVs\n(orders, items, payments, reviews, ...)\ninclude/data/"] -->|"Airflow DAG (chunked parallel load)"| BRONZE[("BRONZE LAYER\nClickHouse (raw_* tables)\nUnfiltered & Untrusted")]
    end

    subgraph DBT["2. Transformation & Quality (dbt-clickhouse)"]
        SEED["dbt seed\n(category_translation)"] --> SILVER_STG
        BRONZE -->|"dbt run (staging)"| SILVER_STG["SILVER: Staging (stg_*)\nType casting, trim, status filter,\npayments, deduplication (limit 1 by key)"]
        SILVER_STG -->|"dbt run (intermediate)"| SILVER_INT["SILVER: Intermediate\n(int_order_sla_calculated)\nSLA + full-order GMV & payment join"]
        SILVER_INT -->|"dbt run (marts)"| GOLD[("GOLD LAYER (marts)\n- fct_operational_delivery (Partitioned)\n- dim_sellers (Risk Category)\n- dim_customers (customer_unique_id Segments)")]
        GOLD -.->|"dbt test"| TESTS{"Data Quality Gates\nunique, not_null, accepted_values,\nrelationships, custom SLA tests"}
    end

    subgraph SERVING["3. Consumption & Static Web Portal"]
        GOLD -->|"ClickHouse HTTP :8123"| METABASE["Metabase BI (Local)"]
        GOLD -->|"download_fact.py & build_web_data.py"| JSON["Standalone Data Bundle\n(docs/data/bundle.js ~1 MB)"]
        JSON --> WEB["Web Dashboard + Peta Interaktif\n(Leaflet + OpenStreetMap + ECharts)\ndocs/index.html"]
        WEB -->|"Deploy 1-Klik"| VERCEL["Vercel CDN / GitHub Pages"]
    end
```

---

## Key Executive Findings & Business Insights

| Metrik Kunci                         | Nilai Saat Ini                     | Temuan & Rekomendasi Bisnis                                                                                                                                                                     |
| :----------------------------------- | :--------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **On-Time Delivery Rate**      | **91.89%**                   | Ketepatan waktu nasional baik, tetapi menyembunyikan disparitas regional yang ekstrem.                                                                                                          |
| **Average Delivery Time**      | **12.56 hari**               | Rata-rata durasi pemenuhan pesanan dari pembelian hingga diterima pelanggan (96.455 pesanan unik terkirim).                                                                                     |
| **Carrier Transit Bottleneck** | **9.33 hari (74.3%)**        | **Akar Masalah Utama:** ~74% waktu tunggu terjadi di perjalanan kurir, jauh melampaui pemrosesan seller (2.81 hari) dan persetujuan pembayaran (0.43 hari).                               |
| **Payment Approval Gap**       | **33.0 jam vs 4.5 jam**      | Pembayaran *boleto* membutuhkan rata-rata **33,01 jam** untuk verifikasi dibanding *credit card* (**4,45 jam**), memperpanjang Stage 1 SLA.                                     |
| **Regional Disparity**         | **AL (24.0%), MA (19.6%)**   | Wilayah Northeast Brazil mengalami rasio keterlambatan hingga **3x lipat** dibanding Southeast (SP, SC, PR < 6%). Direkomendasikan *Regional Fulfillment Center* di Salvador/Fortaleza. |
| **Customer Satisfaction Drop** | **4.30 → 2.57 (skala 5.0)** | Keterlambatan menurunkan skor ulasan **1.73 poin**, dan pesanan terlambat >14 hari jatuh ke **1.71 / 5.0**.                                                                         |

---

## Struktur Repositori

```text
├── .github/workflows/          # CI/CD Workflows
│   ├── ci.yml                  # SQLFluff lint, dbt parse, py_compile, dbt build di ClickHouse 24.8
│   └── deploy_docs.yml         # Auto-build dbt docs & deploy static portal ke GitHub Pages
├── docs/                       # Static Web Portal (Vercel outputDirectory & GitHub Pages)
│   ├── index.html              # Web Dashboard & Peta Interaktif Pengiriman Brazil (Bahasa Indonesia)
│   ├── assets/                 # Modular CSS (styles.css) & JS (app.js — Leaflet OSM + ECharts)
│   ├── data/                   # Standalone pre-aggregated data bundle (bundle.js)
│   └── .nojekyll               # Bypass Jekyll parser di GitHub Pages
├── DustiniaDelixia_Groceria/   # Core Data Platform
│   ├── dags/
│   │   └── operational_analyst_dag.py  # ELT Airflow DAG (Chunked Bronze -> dbt seed/run/test)
│   ├── dbt_dustinia/           # dbt-clickhouse project
│   │   ├── dbt_project.yml     # Medallion layer configuration (seeds, staging, intermediate, marts)
│   │   ├── profiles.yml        # Dev (localhost:8123) & Prod ClickHouse profiles
│   │   ├── macros/             # Custom schema name resolver macro
│   │   ├── seeds/              # Reference CSV seeds (category_translation)
│   │   ├── models/             # Modular SQL models (Bronze -> Silver -> Gold)
│   │   └── tests/              # Custom singular SLA and data integrity tests
│   ├── include/data/           # Raw Brazilian E-Commerce (Olist) CSV datasets
│   ├── sql/
│   │   ├── create_raw_tables.sql  # DDL tabel Bronze di ClickHouse (8 raw tables)
│   │   └── legacy/                # Arsip skrip SQL pra-dbt (historis)
│   ├── download_fact.py        # Ekspor Gold fact table ke CSV (ClickHouse / --from-raw-csv)
│   ├── build_web_data.py       # Generator pre-aggregated JSON payloads untuk docs/data/
│   ├── .env.example            # Template environment variables Docker Compose
│   ├── docker-compose.yaml     # Orchestrasi multi-container (Airflow, ClickHouse, Metabase, Postgres)
│   └── Dockerfile              # Custom Airflow image dengan isolated dbt-venv runtime
├── vercel.json                 # Konfigurasi deployment static Vercel (outputDirectory: docs)
└── README.md                   # Dokumentasi utama proyek
```

---

## Panduan Menjalankan Proyek Secara Lokal

### Prasyarat

- **Docker & Docker Compose** (Alokasi minimal 6–8 GB RAM direkomendasikan)
- **Python 3.10+** (untuk script generator data & preview web lokal)
- **Git**

---

### Langkah 1: Jalankan Container Platform (Airflow, ClickHouse, Metabase)

Masuk ke folder `DustiniaDelixia_Groceria`:

```bash
cd DustiniaDelixia_Groceria

# 0. Salin template environment variables (opsional jika ingin ubah kredensial)
cp .env.example .env

# 1. Build custom image (mengisolasi runtime dbt & Airflow)
docker compose build

# 2. Inisialisasi database metadata Airflow (sekali saja)
docker compose up airflow-init

# 3. Jalankan semua services di background
docker compose up -d
```

Pastikan semua service berstatus healthy:

```bash
docker compose ps
```

Layanan yang aktif:

- **Airflow Webserver**: [http://localhost:8080](http://localhost:8080) *(user: `airflow` | pass: `airflow`)*
- **ClickHouse HTTP**: [http://localhost:8123](http://localhost:8123)
- **ClickHouse Native TCP**: `localhost:9000`
- **Metabase BI**: [http://localhost:3000](http://localhost:3000)

---

### Langkah 2: Eksekusi Pipeline End-to-End di Airflow

1. Buka browser ke [http://localhost:8080](http://localhost:8080) dan login.
2. Cari DAG bernama `operational_analyst_dag`.
3. Aktifkan toggle DAG dan klik tombol **Trigger DAG**.
4. Alur eksekusi akan berjalan otomatis:
   $$
   \text{start} \longrightarrow \text{create\_raw\_tables} \longrightarrow \text{load\_* (8 tabel paralel)} \longrightarrow \text{dbt\_seed} \longrightarrow \text{dbt\_run} \longrightarrow \text{dbt\_test} \longrightarrow \text{end}
   $$
5. Setelah task `dbt_test` selesai, layer **Bronze**, **Silver**, dan **Gold** di ClickHouse sudah terisi dan tervalidasi penuh!

---

### Langkah 3: Menjalankan dbt Secara Manual (Opsional)

```bash
cd DustiniaDelixia_Groceria/dbt_dustinia

# Install dbt-clickhouse di virtualenv Anda
pip install -r ../requirements-dbt.txt

# Tes koneksi ke ClickHouse Docker
dbt debug --profiles-dir .

# Jalankan seed, transformasi model Medallion, dan pengujian kualitas data sekaligus
dbt build --profiles-dir .

# Generate dokumentasi & lineage DAG
dbt docs generate --profiles-dir .
dbt docs serve --profiles-dir .
```

---

### Langkah 4: Membuka Dashboard Web (Tanpa Server Python)

Website sudah terpaket mandiri di folder `docs/` (`docs/data/bundle.js`), jadi kamu bisa:

1. **Buka langsung secara lokal:** Klik dua kali file `docs/index.html` di browser — tidak perlu menjalankan Python dan tidak membutuhkan API key peta.
2. **Deploy ke Vercel:** Cukup hubungkan repositori ini ke **Vercel** — konfigurasi [vercel.json](vercel.json) otomatis mempublikasikan folder `docs/` sebagai static site.

*(Opsional)* Jika suatu saat kamu memperbarui data mentah dan ingin membangun ulang `docs/data/bundle.js` dari Gold mart:

```bash
python DustiniaDelixia_Groceria/build_web_data.py
```

---

## Keahlian yang Ditunjukkan dalam Portofolio Ini

- **Modern Analytics Engineering**: Medallion Architecture (Bronze → Silver → Gold), `dbt seed`, modular SQL, data contracts, `customer_unique_id` dimensional modeling, dan ClickHouse `MergeTree` partitioning.
- **Workflow Orchestration**: Apache Airflow DAG design, isolated Python runtimes, parallel chunked ingestion, dan dependency graph yang bersih.
- **Data Quality & Governance**: Automated testing dengan dbt schema tests (`unique`, `not_null`, `accepted_values`, `relationships`), singular SQL anomaly tests, dan SQLFluff linting.
- **DevOps & CI/CD**: Docker containerization, GitHub Actions CI dengan ephemeral ClickHouse 24.8 service, serta hosting static web portal di **Vercel & GitHub Pages**.
- **Interactive Web Analytics & Geospatial Storytelling**: Pre-aggregated OLAP JSON cubes, cross-filtering dua arah antara peta **Leaflet.js** (bubbles, heatmap, corridor arcs) dan grafik **Apache ECharts**.

---

## Author

**Mahendra Agung Darmawan***Final Project — Manajemen Cerdas Informasi (MCI)*

- Email: [amahendra952@gmail.com](mailto:amahendra952@gmail.com)
- GitHub: [@Mahendra-TC24](https://github.com/Mahendra-TC24)
- Repository: [FP-MCI---Logistic-Analytic](https://github.com/Mahendra-TC24/FP-MCI---Logistic-Analytic)
