# Changelog

## [0.2.0] - 2026-12-27
### Added
- **CLINIQ DATA React/TypeScript Frontend (`frontend/`):**
  - Clean light healthcare SaaS design system (`tokens.css`) with Inter typography, tabular numbers, collapsible sidebar, mobile drawer, and subtle Framer Motion transitions respecting `prefers-reduced-motion`.
  - Reusable components: `Button`, `IconButton`, `StatusBadge`, `Tooltip`, `StatCard`, `ChartCard`, `SearchBar`, `FilterDropdown`, `DataTable`, `Pagination`, `EmptyState`, `ErrorState`, `LoadingSkeleton`, `ConfirmationDialog`, `ToastProvider`, `CountUp`.
  - Six backend-connected pages: `Overview`, `Data Pipeline` (7-stage workflow + run trigger), `Data Quality` (filterable rejection ledger + drug/HbA1c/null charts), `Research Workspace` (exact question + funnel + approved template runner + audit history), `Privacy & Governance`, and `Settings`.
  - Typed API services (`frontend/src/services/`) and Vite `/api` proxy configuration.
- **Minimal CORS Middleware:** Added env-configurable `CORSMiddleware` to `src/clinical_platform/api/app.py` (defaulting to `localhost:5173` / `127.0.0.1:5173`).
- **Root Engineering Docs:** Added `prd.md`, `architecture.md`, `rule.md`, `phases.md`, `design.md`, `memory.md`, `TASKS.md`, and `CHANGELOG.md`.

### Verified
- `cd frontend && npm run build`: `tsc -b && vite build` clean (2.65s, zero TS errors).
- `.venv/bin/pytest -v`: 8 passed (1.80s).
- Full-stack integration check: Vite dev HTML `200`, `/api/quality/summary` proxied `1,891,032` rows, `/api/research/metformin-hba1c` returned `66`, CORS preflight allowed `http://localhost:5173`.

## [0.1.0] - 2026-12-27
### Added
- Reusable Medallion ETL pipeline (`ingest`, `normalize`, `privacy`, `gold`, `run`) with PyArrow bulk map registration (**13.35s** full 1.89M-row run).
- Keyed HMAC-SHA256 pseudonymization (`pid_`, `enc_`, `pay_`), direct PII removal, and optional deterministic per-patient date shifting.
- FastAPI aggregate query API with approved parameterized SQL templates, server-side `<10` suppression, audit log, and `fcntl.flock` concurrency guard.
- Streamlit fallback dashboard (`src/clinical_platform/dashboard/app.py`).
- Automated `pytest` suite covering all 18 core/boundary/bad-input/privacy scenarios.
- `README.md`, `NEURO.md`, and `docs/*.md`.
