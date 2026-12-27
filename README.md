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

### 4. Start the Frontend (`CLINIQ DATA` — React + TypeScript)

```bash
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. In development, Vite proxies `/api/*` directly to `http://127.0.0.1:8000` (override via `frontend/.env` or the **Settings** page).

*(Optional Streamlit fallback UI is also kept at `src/clinical_platform/dashboard/app.py`: `.venv/bin/streamlit run src/clinical_platform/dashboard/app.py`.)*

### 5. Run Tests & Frontend Build

```bash
.venv/bin/pytest -v
cd frontend && npm run build
```

### 6. Hosting on Vercel (Frontend)

Deploy **`frontend/`** to Vercel while keeping the FastAPI + DuckDB backend on a persistent Python host (or running locally for the hackathon demo). **Never upload `data/`, `artifacts/`, or `.env` to GitHub or Vercel.**

1. Push the repository to GitHub (`.gitignore` already excludes `data/`, `artifacts/`, `.env`, `*.csv`, `*.parquet`, `*.duckdb`).
2. In Vercel, import the repo and set:
   - **Root Directory:** `frontend`
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - **Environment Variable:** `VITE_API_BASE_URL` = `https://<your-backend-url>` (or set it later from the **Settings** page in the UI)
3. [frontend/vercel.json](frontend/vercel.json) handles SPA route rewrites (`/pipeline`, `/quality`, `/research`, `/privacy`, `/settings`).
4. On the backend host, set `CORS_ORIGINS=https://<your-vercel-app>.vercel.app` so browser requests are permitted.

> **Why not host the DuckDB/ETL backend on Vercel?** Vercel serverless functions use ephemeral filesystems and strict payload/timeout limits, which do not fit a 340 MB CSV → DuckDB Medallion pipeline or a persistent local analytical store.

### 7. Hosting the Backend on Render (Docker Blueprint)

The repo includes [Dockerfile](Dockerfile), [.dockerignore](.dockerignore), and [render.yaml](render.yaml) (zero datasets or secrets baked in).

1. Open **https://dashboard.render.com/blueprints** → **New Blueprint Instance** → connect **`Rohityadavxcode/mini-clinical-data-platform`**.
2. Render auto-configures `cliniq-data-api` with `/api/health`, auto-generated `PSEUDONYM_HMAC_SECRET`, and `CORS_ORIGINS=https://frontend-nine-nu-48.vercel.app`.
3. Copy your Render backend URL (e.g., `https://cliniq-data-api.onrender.com`).
4. On Vercel (`rohit-yadav7/frontend` → Settings → Environment Variables), add:
   - `VITE_API_BASE_URL` = `https://cliniq-data-api.onrender.com`
   - Redeploy frontend (or paste the URL temporarily into the **Settings** page in the UI).
   - *Note:* Per hackathon rules, the source CSV dataset is never committed or baked into the Docker image, so the Docs RAG assistant (`/api/assistant/ask`) works immediately on Render, while clinical cohort queries require loading a dataset folder onto the host (`POST /api/pipeline/run`).

## Data Handling Rules

- **Source data is never committed** (`.gitignore` excludes `data/`, `artifacts/`, `*.csv`, `*.parquet`, `*.duckdb`, `.env`, `frontend/node_modules/`, `frontend/dist/`).
- **Exact research question:** Distinct patients aged ≥ 18 on their earliest metformin `START` date, with `Diabetes` (SNOMED `44054006`) on any date, and at least one HbA1c (LOINC `4548-4`, unit `%`) strictly `> 5.7` on a calendar date strictly later than their first metformin date.
- **No arbitrary SQL or row-level endpoints** are exposed to researchers. Counts below `10` are suppressed server-side as `<10`.

## Project Documentation

- [prd.md](prd.md) — Product requirements & scope.
- [architecture.md](architecture.md) — Full-stack architecture overview.
- [rule.md](rule.md) — Clinical, privacy, and engineering guardrails.
- [phases.md](phases.md) — Delivery phase checklist.
- [design.md](design.md) — CLINIQ DATA design tokens, components, and responsive system.
- [memory.md](memory.md) — Compact verified project memory snapshot.
- [NEURO.md](NEURO.md) — Permanent detailed engineering memory and handoff state.
- [CHANGELOG.md](CHANGELOG.md) & [TASKS.md](TASKS.md) — Change history and task tracker.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATA_DICTIONARY.md](docs/DATA_DICTIONARY.md), [docs/PRIVACY.md](docs/PRIVACY.md), [docs/AI_USAGE_LOG.md](docs/AI_USAGE_LOG.md).
