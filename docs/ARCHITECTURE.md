# Architecture

The platform is a simple modular monolith built with Python 3.11, DuckDB, Parquet, FastAPI, Streamlit, and pytest. Distributed infrastructure (Spark, Kafka, Redis, Kubernetes) is intentionally omitted because ~1.89M rows process in seconds on a single machine with DuckDB and columnar Parquet.

## Data Flow

```mermaid
flowchart LR
    CSV["Source CSVs (patients, conditions, medications, observations)"]
    ING["ingest.py\n(schema check, all-VARCHAR)"]
    BRZ["Bronze Parquet\n(+ _source_file, _source_row)"]
    NRM["normalize.py\n(dedup, dates, FK, units, RxNorm)"]
    REJ["Rejection Ledger\n(non-PII audit Parquet)"]
    SLV["Silver Parquet"]
    PRV["privacy.py + gold.py\n(HMAC-SHA256, drop PII, optional date shift)"]
    GLD["Gold Parquet + DuckDB\n(atomic swap)"]
    QRY["templates.py\n(approved SQL + <10 suppression)"]
    API["FastAPI Backend\n(background lock, audit log)"]
    UI["Streamlit Dashboard\n(HTTP client only)"]

    CSV --> ING --> BRZ --> NRM
    NRM --> SLV --> PRV --> GLD --> QRY --> API --> UI
    NRM --> REJ
```

## Module Responsibilities

| Module | Responsibility |
|---|---|
| `src/clinical_platform/config.py` | Environment-driven settings, clinical reference constants, storage paths |
| `src/clinical_platform/pipeline/mappings.py` | Verified CSV headers, explicit RxNorm generic map, PII column drop list |
| `src/clinical_platform/pipeline/ingest.py` | Input folder/file/header validation and verbatim Bronze Parquet ingestion |
| `src/clinical_platform/pipeline/normalize.py` | Deduplication, literal calendar-date validation, FK checks, drug/unit normalization, rejection ledger |
| `src/clinical_platform/pipeline/privacy.py` | Keyed HMAC-SHA256 ID pseudonymization and deterministic per-patient date shift |
| `src/clinical_platform/pipeline/gold.py` | Direct PII removal, Gold Parquet output, atomic DuckDB materialization |
| `src/clinical_platform/pipeline/run.py` | One-command CLI, `fcntl.flock` concurrency guard, live status JSON, run history |
| `src/clinical_platform/queries/templates.py` | Approved parameterized DuckDB queries, `<10` server-side suppression, audit log |
| `src/clinical_platform/api/app.py` | REST endpoints, background pipeline execution, safe HTTP error handling |
| `src/clinical_platform/dashboard/app.py` | 7-view light clinical UI consuming FastAPI over HTTP exclusively |

## API Endpoints

- `GET /api/health` — liveness, Gold DB readiness, suppression threshold, explicit `auth_implemented: false` flag.
- `GET /api/pipeline/status` — active flag, latest stage/progress, run history, Gold row counts.
- `POST /api/pipeline/run` — schedules a locked background pipeline run (`202 Accepted` or `409 Conflict`).
- `GET /api/quality/summary` — latest data-quality metrics, rejection breakdown, drug/HbA1c stats, trends.
- `GET /api/research/templates` — lists approved query templates and parameter schemas.
- `GET /api/research/metformin-hba1c` — runs the exact hackathon research cohort query + funnel.
- `POST /api/research/query` — runs an approved parameterized query template (`400` on invalid template/params).
- `GET /api/research/query-history` — returns sanitized query audit log entries (no PII).

## Optional Feature Beyond Spec

- **Cohort Funnel Breakdown + Run-over-Run Quality Ledger:** Alongside the final aggregate count, the platform returns a suppression-safe step-by-step cohort funnel (total → Diabetes → metformin → adult+Diabetes+metformin → post-start HbA1c > 5.7%) and persists rejection reasons with exact row numbers (`_source_file`, `_source_row`) without storing PII.
- **Per-Patient Deterministic Date Shifting (Bonus):** Enabled via `--enable-date-shift`; uses a domain-separated HMAC-SHA256 integer shift across all four tables so age and relative date ordering remain exact while raw dates change.
