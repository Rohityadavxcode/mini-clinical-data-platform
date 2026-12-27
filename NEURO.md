# NEURO.md

Permanent engineering memory and continuation document for **Mini Clinical Data Platform** (Dumroo Hackathon 2026 — Problem 3: Healthcare).

## 1. Project Identity
- **Project:** Mini Clinical Data Platform
- **Challenge:** Dumroo Hackathon 2026, Problem 3 (27 Dec 2026 7:00 PM IST – 28 Dec 2026 7:00 PM IST)
- **Primary Objective:** Reusable Medallion ETL pipeline transforming `patients.csv`, `conditions.csv`, `medications.csv`, and `observations.csv` into a privacy-safe DuckDB analytical store answering:
  > Distinct patients aged >= 18 on their earliest metformin `START` date, with `Diabetes` (SNOMED `44054006`) on any date, and at least one HbA1c (LOINC `4548-4`, unit `%`) strictly `> 5.7` on a calendar date strictly later than their first metformin date.
- **Tech Stack:** Python 3.11 (`.venv` via `uv`), DuckDB 2.0.1, PyArrow 26.0.1, Pandas 3.1.2, FastAPI 0.169.0, Uvicorn 0.58.0, Streamlit 1.69.0 (fallback), React 19 + TypeScript 5.8 + Vite 6 + Recharts + Framer Motion + Lucide Icons (`frontend/`), Pydantic 2.14.4, Pytest 9.2.0.

## 2. Current Project Architecture
- **Modular monolith** (`src/clinical_platform/`), no Spark/Kafka/Redis/microservices.
- **Data Flow:** Source CSVs → `ingest.py` (Bronze Parquet, all-VARCHAR + `_source_file`, `_source_row`) → `normalize.py` (Silver Parquet + non-PII rejection ledger) → `privacy.py` + `gold.py` (HMAC-SHA256 pseudonymization, direct PII drop, optional per-patient date shift, PyArrow bulk map registration, atomic DuckDB swap) → `queries/templates.py` (approved parameterized SQL, `< 10` suppression, audit log) → `api/app.py` (FastAPI) → `dashboard/app.py` (Streamlit HTTP client only).
- **Database:** `artifacts/clinical_platform.duckdb` containing ONLY pseudonymized Gold tables (`patients`, `conditions`, `medications`, `observations`, `metadata`). Raw PII never enters DuckDB.
- **API Endpoints:** `/api/health`, `/api/pipeline/status`, `/api/pipeline/run`, `/api/quality/summary`, `/api/research/templates`, `/api/research/metformin-hba1c`, `/api/research/query`, `/api/research/query-history`.

## 3. Repository Structure
- `src/clinical_platform/config.py` — Centralized env settings, clinical constants, artifact paths.
- `src/clinical_platform/pipeline/mappings.py` — Verified CSV headers, explicit RxNorm generic map, PII drop list.
- `src/clinical_platform/pipeline/ingest.py` — Schema/empty/missing validation and verbatim Bronze Parquet load.
- `src/clinical_platform/pipeline/normalize.py` — Deduplication, literal calendar-date validation, FK checks, drug/unit normalization, rejection ledger.
- `src/clinical_platform/pipeline/privacy.py` — Keyed HMAC-SHA256 ID pseudonymization and domain-separated per-patient date shift.
- `src/clinical_platform/pipeline/gold.py` — Direct PII drop, PyArrow bulk ID-map registration, Gold Parquet, atomic DuckDB build.
- `src/clinical_platform/pipeline/run.py` — One-command CLI (`clinical-pipeline`), `fcntl.flock` lock, status/history JSON.
- `src/clinical_platform/queries/templates.py` — Approved parameterized DuckDB queries, `< 10` suppression, audit log.
- `src/clinical_platform/api/app.py` — FastAPI service with locked background pipeline runner and safe error handling.
- `src/clinical_platform/dashboard/app.py` — 7-view light clinical UI (Overview, Data Sources, Pipeline Monitor, Data Quality, Research Queries, Privacy & Security, Documentation).
- `tests/test_platform.py` — 8 pytest functions covering all 18 Phase 9 scenarios plus API governance checks.
- `docs/ARCHITECTURE.md`, `docs/DATA_DICTIONARY.md`, `docs/PRIVACY.md`, `docs/AI_USAGE_LOG.md`, `README.md`.

## 4. Completed Work
- **Dataset download & profiling:** Extracted official `coherent-clinical-data-csv` (gitignored in `data/`) and profiled all 4 files with stdlib Python.
- **Core Medallion ETL & Privacy Pipeline:** Implemented, tested, and optimized `gold.py` (PyArrow bulk table registration cut full 1.89M-row runtime from `82s` to `13.35s`). Verified against real dataset with and without `--enable-date-shift`.
- **Query Governance & FastAPI Backend:** Implemented parameterized template layer with server-side `< 10` suppression and JSONL audit log. Verified live over HTTP.
- **Streamlit Clinical Dashboard:** Implemented 7-page light-themed UI consuming FastAPI over HTTP only; syntax verified via `py_compile`.
- **Test Suite:** 8/8 tests passing (`pytest -v`, 2.72s). Covers missing/empty files, duplicate/orphan/impossible-date/inverted-date/missing-birth/unsupported-unit rejection, age=17/18 + leap-year birthday, same-day vs later-day HbA1c, `5.7` vs `>5.7`, multi-test deduplication, `<10` suppression, HMAC stability, zero PII in Gold, missing HMAC secret failure, date-shift invariance, and FastAPI SQL-injection rejection.
- **Documentation:** `README.md`, `docs/ARCHITECTURE.md`, `docs/DATA_DICTIONARY.md`, `docs/PRIVACY.md`, `docs/AI_USAGE_LOG.md`.

## 5. Current Development Status
- **Current phase:** v0.3.0 complete (Medallion ETL + Privacy + FastAPI + **CLINIQ DATA** React/TS UI + Docs-Only BM25 RAG + One-Click Automation).
- **Latest working feature:** Local BM25 Docs-Only RAG (`12` docs, `66` chunks, `patient_records_indexed: false`) with deterministic DuckDB SQL routing, `AI Assistant` chat page, `scripts/start.sh`, `scripts/healthcheck.sh`, and Admin Automation panel (`quick-run`, `export-report`, live diagnostics).
- **Verified primary answer:** **`66`** distinct patients (matched Python cross-check, standard Gold run, date-shifted Gold run, FastAPI, Vite `/api` proxy, and RAG SQL router in `64.5 ms`).
- **Tests:** `.venv/bin/pytest -v` → **9/9 passing** (3.58s); `cd frontend && npm run build` clean (3.67s).

## 6. Pending Tasks (Optional / Nice-to-have)
1. Interactive browser visual walkthrough (desktop + mobile widths, zero console errors) and hackathon demo capture.
2. Optional docs-only RAG AI Assistant page (ChromaDB/FAISS over `docs/*.md`, strictly no patient records, no LLM-generated SQL).
3. Add user authentication / RBAC if deploying beyond a local hackathon demo.
4. Expand `RXNORM_GENERIC_MAP` beyond the verified top 37 RxNorm codes if researchers need generic coverage for the remaining `8,053` unmapped medication rows (`2.2%`).

## 7. Known Bugs and Issues
- **No known critical bugs.**
- **Warning (non-blocking):** `pytest` prints a `StarletteDeprecationWarning` about `httpx` vs `httpx2` in FastAPI's `TestClient`. Tests pass cleanly.
- **Auth not implemented:** `GET /api/health` explicitly reports `"auth_implemented": false`. Documented in `PRIVACY.md` and UI.
- **Unmapped medications:** `8,053` of `371,140` accepted medication rows (`2.17%`) are intentionally left `generic_name = NULL` (`drug_map_status = 'unmapped'`) rather than guessing. None of them are metformin.

## 8. Technical Decisions
- **Python 3.11 + DuckDB + Parquet:** Prebuilt wheels install reliably; handles 1.89M rows in ~13s on one machine without distributed infra.
- **All-VARCHAR Bronze load:** Prevents silent type coercion before validation/rejection.
- **PyArrow bulk registration in `gold.py`:** Replaced slow row-by-row DuckDB `executemany` (6× speedup: 82s → 13.35s).
- **Strict `%` unit check for HbA1c:** Rejects non-`%` units (including `mmol/mol`) as `unsupported_hba1c_unit` instead of silently guessing conversions.
- **Reject `STOP < START`:** Quarantines all 70 inverted medication rows (`0` are metformin) into `rejections/medications_rejected.parquet`.
- **No hardcoded secrets:** Pipeline refuses to run without a real `PSEUDONYM_HMAC_SECRET`.
- **Pseudonymize `PATIENT`, `ENCOUNTER`, and `PAYER`:** Zero raw source UUIDs appear in Gold.
- **Atomic DuckDB swap:** Writes `.duckdb.tmp` then `os.replace` so API readers never observe a partial database.

## 9. Commands and Environment
```bash
cd /home/rohit-yadav/mini-clinical-data-platform

# Setup
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python -e ".[dev]"
cp .env.example .env   # set PSEUDONYM_HMAC_SECRET (never commit .env)

# Run pipeline (standard / with date shifting)
.venv/bin/clinical-pipeline --input-dir data/coherent-clinical-data-csv
.venv/bin/clinical-pipeline --input-dir data/coherent-clinical-data-csv --enable-date-shift

# Run API & Dashboard
.venv/bin/uvicorn clinical_platform.api.app:app --host 127.0.0.1 --port 8000
.venv/bin/streamlit run src/clinical_platform/dashboard/app.py

# Run tests
.venv/bin/pytest -v
```
*(Do not record actual secrets or `.env` values here.)*

## 10. Dataset Information (Verified)
- Source: MITRE Coherent Data Set (`coherent-clinical-data-csv`, CC BY 4.0) — stored locally in gitignored `data/`.
- `patients.csv`: 3,539 rows, 25 cols, 0 dups, 0 bad dates. Blanks: `DEATHDATE` (2,000), `SUFFIX` (3,477), `MAIDEN` (2,424), `ZIP` (1,660), `DRIVERS` (55), `PASSPORT` (104), `PREFIX` (60), `MARITAL` (292).
- `conditions.csv`: 35,874 rows, 6 cols, 0 dups, 0 orphans. Blanks: `STOP` (22,007). `44054006` + `Diabetes`: 382 rows.
- `medications.csv`: 371,210 rows, 13 cols, 0 dups, 0 orphans, **70 `STOP < START` rejected** (0 metformin). Blanks: `STOP` (11,819), `REASONCODE` (83,270), `REASONDESCRIPTION` (83,270). Metformin: RxNorm `860975` (`24 HR Metformin hydrochloride 500 MG Extended Release Oral Tablet`, 28,065 rows). RxNorm mapped: 363,087; unmapped: 8,053.
- `observations.csv`: 1,480,409 rows, 8 cols, 0 orphans, **1,249 exact duplicates rejected** (including 1 HbA1c). Blanks: `UNITS` (51,831), `ENCOUNTER` (69,531). HbA1c (`4548-4`): 31,233 accepted rows, 100% `%`, range `2.3`–`9.6`.
- **Verified Cohort Funnel:** 3,539 total → 382 Diabetes (`44054006`) → 215 metformin → 215 adult + Diabetes + metformin → **66** HbA1c > 5.7% strictly after first metformin date (`4` patients excluded by strict `>` because elevated HbA1c occurred only on the same day).

## 11. Testing History
- `pytest -v` (initial run): 3 passed, 5 failed (`BinderException` ambiguous `CODE` column in `_normalize_medications`). Fixed by qualifying column aliases in `normalize.py`.
- `pytest -v` (post-fix): **8 passed, 1 warning in 1.61s**.
- Real-dataset plain run (`13ae50ddfa8c`): succeeded in ~82s (`1,891,032` in / `1,889,713` accepted / `1,319` rejected / count = `66`).
- Optimized `gold.py` (PyArrow bulk registration) + real-dataset date-shift run (`e2ed0e49c111`): succeeded in **13.35s** (count = `66`, `raw_id_overlap = 0`, `shifted_sample = 20/20`).
- `pytest -v` (post-optimization): **8 passed, 1 warning in 2.72s**.
- Live FastAPI smoke test (port 8011): verified `/api/health`, `/api/pipeline/status`, `/api/quality/summary`, `/api/research/metformin-hba1c` (`66`), `/api/research/query` (`382`), `400` on invalid template, `/api/research/query-history`.
- `py_compile` on `src/clinical_platform/dashboard/app.py`: passed.
- Frontend build (`cd frontend && npm run build`): `tsc -b && vite build` passed in **2.65s** (zero TS errors, lazy-loaded route chunks).
- Post-CORS `pytest -v`: **8 passed, 1 warning in 1.80s**.
- Live full-stack integration test (FastAPI `:8000` + Vite `:5173`): HTML `200`, proxied `/api/quality/summary` = `1,891,032` rows, proxied `/api/research/metformin-hba1c` = `66`, CORS `Access-Control-Allow-Origin: http://localhost:5173`.

## 12. Next Exact Action
Open `http://127.0.0.1:5173` in a browser alongside FastAPI on `:8000` for a desktop + mobile visual walkthrough and demo capture (and verify zero browser console warnings/errors).

## 13. Instructions for the Next AI
- Read `NEURO.md` first.
- Inspect `git status` and current files before editing.
- Do not repeat completed ETL/API/dashboard work or commit `data/`, `artifacts/`, or `.env`.
- Preserve the exact cohort rules (`66` on the Coherent dataset) and `< 10` suppression.
- Run `.venv/bin/pytest -v` after any change and update `NEURO.md` before finishing.
