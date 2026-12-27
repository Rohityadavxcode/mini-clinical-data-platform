# Engineering & Safety Rules — CLINIQ DATA

Non-negotiable rules for all contributors and AI coding agents working in this repository.

## 1. Data & Clinical Rules (Do Not Alter)
- Type 2 diabetes = `conditions.CODE = '44054006'` AND `DESCRIPTION = 'Diabetes'` on any date.
- First metformin date = earliest `START` calendar date across rows normalized to `metformin`.
- Adult age = exact calendar age `>= 18` on the first metformin date (birthday- and leap-year-safe).
- HbA1c = `observations.CODE = '4548-4'`, unit `%`, numeric value strictly `> 5.7`, on a calendar date strictly later (`>`) than the first metformin date.
- Calendar dates are parsed literally as written (`YYYY-MM-DD`); never convert timezones.
- Count each qualifying patient once (`COUNT(DISTINCT patient_pid)`).

## 2. Privacy & Security Rules
- Never commit `data/`, `artifacts/`, `.env`, `*.csv`, `*.parquet`, or `*.duckdb`.
- Never hardcode HMAC secrets or fallback keys.
- Never expose raw patient IDs, names, addresses, SSNs, or identity maps in Gold tables, API responses, rejection ledgers, logs, or UI.
- Never expose arbitrary SQL execution endpoints.
- Enforce minimum cohort suppression (`< 10`) server-side before returning responses.
- Never claim authentication exists while `auth_implemented` is `false`.

## 3. Code & Frontend Quality Rules
- Every statistic shown in the UI must originate from a real backend API response.
- Never simulate pipeline progress when no pipeline is running.
- Never compute cohort counts inside React or with an LLM.
- Never guess unknown drug names or unverified clinical unit conversions.
- Use TypeScript strictly (`strict: true`, avoid `any`, keep API calls inside `frontend/src/services/`).
- Respect `prefers-reduced-motion` and keep UI animations between 150–300 ms.
- Run `.venv/bin/pytest -v` and `cd frontend && npm run build` after changes.
- Update `memory.md` and `NEURO.md` after meaningful milestones.
