# Privacy, Security & Query Governance

## Controls Implemented

1. **Keyed HMAC-SHA256 Pseudonymization**
   - `PATIENT` / `Id` → `pid_<24 hex chars>`
   - `ENCOUNTER` → `enc_<24 hex chars>`
   - `PAYER` → `pay_<24 hex chars>`
   - Secret is loaded strictly from `PSEUDONYM_HMAC_SECRET` in environment/`.env`; the pipeline fails loudly if missing or still set to the `.env.example` placeholder.
   - Same secret + same input produces stable pseudonymous IDs across reruns. Different secrets produce unlinkable tokens.

2. **Direct & Location PII Exclusion**
   - Gold Parquet files and `clinical_platform.duckdb` exclude: `Id`, `SSN`, `DRIVERS`, `PASSPORT`, `PREFIX`, `FIRST`, `LAST`, `SUFFIX`, `MAIDEN`, `BIRTHPLACE`, `ADDRESS`, `CITY`, `COUNTY`, `ZIP`, `LAT`, `LON`.
   - Rejection ledgers store only `_source_file`, `_source_row`, `rejection_reason`, and non-PII `field_detail` (e.g., an invalid date string or unsupported unit) — never names, addresses, or SSNs.

3. **Optional Per-Patient Date Shifting**
   - `--enable-date-shift` shifts every date belonging to a patient (`birth_date`, `death_date`, `start_date`, `stop_date`, `obs_date`) by the same domain-separated HMAC integer offset in `[-DATE_SHIFT_MAX_DAYS, +DATE_SHIFT_MAX_DAYS]`.
   - Calendar-day differences and age-at-event remain mathematically identical, preserving the exact research answer.

4. **Server-Side Minimum Cohort Suppression (`< 10`)**
   - Enforced in `queries/templates.py` before any API response is serialized.
   - Counts strictly below `MIN_COHORT_SIZE` (default `10`) return `count: null`, `display_count: "<10"`, and `suppressed: true`.

5. **Approved Template Query Layer**
   - No arbitrary SQL endpoint exists.
   - Only parameterized DuckDB templates in `APPROVED_TEMPLATES` are callable.
   - SNOMED codes must be digits only; drug names and LOINC codes are length-bounded and bound as SQL parameters.

6. **Audit Logging**
   - Every query appends a JSON line to `artifacts/reports/query_audit.jsonl` containing `query_id`, `template_id`, sanitized `parameters`, `actor`, `executed_at`, `display_count`, `suppressed`, and `suppression_threshold`.

## Known Limits & Multiple-Query Inference Protection

Pseudonymization is **not** full anonymization:

- **Residual quasi-identifiers:** `state`, `gender`, `race`, `ethnicity`, and exact shifted/unshifted `birth_date` could narrow cohorts if individual records were exposed. This platform blocks row-level access completely.
- **Differencing attacks (multiple queries):** Even with `< 10` suppression, two overlapping queries can isolate one person (e.g., `count(A) = 25` and `count(A AND NOT B) = 24` reveals `count(A AND B) = 1`).
  - Planned production defenses (documented, not coded in this prototype):
    1. **Query overlap / delta blocking:** Deny queries whose result set overlaps above a threshold (e.g., 95%) with prior queries by the same researcher.
    2. **Complementary cell suppression:** Suppress paired margins whenever a complementary subset falls below 10.
    3. **Differential privacy / privacy budget (`ε`):** Add calibrated Laplace/Gaussian noise and cap cumulative epsilon per user/study.
    4. **Fixed cohort rounding:** Round released counts to a fixed base (e.g., nearest 5) and enforce minimum filter cardinality.
    5. **Authentication & RBAC:** Not implemented in this hackathon prototype (`GET /api/health` explicitly reports `auth_implemented: false`). Production deployment requires SSO, RBAC, TLS, and encrypted storage.
- **Bronze/Silver staging isolation:** Raw source CSVs and Bronze/Silver Parquet stay strictly inside gitignored local storage (`data/`, `artifacts/bronze/`, `artifacts/silver/`) and are never read by the API or dashboard.
