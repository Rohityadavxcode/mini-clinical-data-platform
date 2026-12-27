# Mini Clinical Data Platform

Dumroo Hackathon 2026 — Problem 3 (Healthcare).  
A reusable Medallion ETL pipeline, privacy-safe DuckDB analytical store, FastAPI query service, and Streamlit dashboard for turning the four synthetic clinical CSV files (`patients.csv`, `conditions.csv`, `medications.csv`, `observations.csv`) into a governed, aggregate-only research platform.

## Architecture

```text
Source CSVs (configurable --input-dir)
  └─ Ingestion (all-VARCHAR + _source_file + _source_row) ──▶ Bronze Parquet
       └─ Normalization, dedup, FK & unit/date checks     ──▶ Silver Parquet + Rejections Ledger
            └─ Keyed HMAC-SHA256 + optional date shift    ──▶ Gold Parquet + Atomic DuckDB
                 └─ Approved templates + <10 suppression  ──▶ FastAPI Backend
                      └─ HTTP only (no DB file access)    ──▶ Streamlit Dashboard
```

## Quick Start

### 1. Setup

```bash
cd mini-clinical-data-platform
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python -e ".[dev]"
cp .env.example .env
```

Generate and paste a random secret into `.env` (`PSEUDONYM_HMAC_SECRET`):

```bash
.venv/bin/python -c "import secrets; print(secrets.token_hex(32))"
```

### 2. Run the Pipeline (One Command)

Pass any compatible folder containing `patients.csv`, `conditions.csv`, `medications.csv`, and `observations.csv`:

```bash
.venv/bin/clinical-pipeline --input-dir /path/to/coherent-clinical-data-csv
```

With the optional per-patient date-shifting bonus enabled:

```bash
.venv/bin/clinical-pipeline --input-dir /path/to/coherent-clinical-data-csv --enable-date-shift
```

### 3. Start the Backend API

```bash
.venv/bin/uvicorn clinical_platform.api.app:app --host 127.0.0.1 --port 8000
```

Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

### 4. Start the Frontend Dashboard

```bash
.venv/bin/streamlit run src/clinical_platform/dashboard/app.py
```

### 5. Run Tests

```bash
.venv/bin/pytest -v
```

## Data Handling Rules

- **Source data is never committed** (`.gitignore` excludes `data/`, `artifacts/`, `*.csv`, `*.parquet`, `*.duckdb`, `.env`).
- **Exact research question:** Distinct patients aged ≥ 18 on their earliest metformin `START` date, with `Diabetes` (SNOMED `44054006`) on any date, and at least one HbA1c (LOINC `4548-4`, unit `%`) strictly `> 5.7` on a calendar date strictly later than their first metformin date.
- **No arbitrary SQL or row-level endpoints** are exposed to researchers. Counts below `10` are suppressed server-side as `<10`.

## Project Documentation

- [NEURO.md](NEURO.md) — Permanent engineering memory and handoff state.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Component architecture and API design.
- [docs/DATA_DICTIONARY.md](docs/DATA_DICTIONARY.md) — Verified source columns and normalization rules.
- [docs/PRIVACY.md](docs/PRIVACY.md) — Pseudonymization, suppression, and differencing-attack defenses.
- [docs/AI_USAGE_LOG.md](docs/AI_USAGE_LOG.md) — Transparent AI usage and verification log.
