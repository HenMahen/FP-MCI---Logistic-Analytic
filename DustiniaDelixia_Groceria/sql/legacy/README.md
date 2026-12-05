# Legacy Pre-dbt SQL Scripts

File-file di folder ini (`create_staging_tables.sql` dan `create_fact_tables.sql`) adalah skrip DDL dan query eksplorasi Metabase dari fase awal proyek **sebelum migrasi penuh ke dbt-clickhouse**.

Seluruh transformasi Silver dan Gold yang aktif saat ini dikelola secara modular dan teruji di [`../../dbt_dustinia/models/`](../../dbt_dustinia/models/).

Skrip aktif yang masih dipakai oleh Airflow ingestion DAG hanyalah [`../create_raw_tables.sql`](../create_raw_tables.sql) (Bronze layer).
