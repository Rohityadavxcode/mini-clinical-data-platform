# AI Usage Log

## Tools Used
- Google Antigravity coding agent (Gemini Helium) for dataset profiling, Medallion pipeline design/implementation, FastAPI/Streamlit scaffolding, test suite creation, and documentation drafting.

## Key Engineering Verifications & Corrections
1. **Did not invent schemas before inspecting data:** Refused to hardcode CSV headers, drug mappings, or research counts before downloading and profiling the actual `coherent-clinical-data-csv` files.
2. **Discovered real dataset anomalies via profiling:**
   - Exact duplicate rows in `observations.csv`: `1,249` (including `1` duplicate HbA1c `4548-4` row).
   - Inverted medication date ranges (`STOP < START`): `70` rows in `medications.csv` (`0` metformin).
   - Same-day boundary sensitivity: `4` adult Diabetes+metformin patients have HbA1c `> 5.7%` only on the exact same calendar date as their first metformin prescription, so strict `>` vs `>=` changes the count from `66` to `70`.
3. **Design choices kept intentionally simple / rejected overengineering:**
   - Rejected Spark, Kafka, Redis, microservices, and unnecessary vector DB/RAG before core correctness.
   - Chose DuckDB + Parquet + FastAPI + Streamlit modular monolith.
   - Rejected hardcoding any HMAC fallback secret; pipeline fails explicitly if `PSEUDONYM_HMAC_SECRET` is unset or still uses the `.env.example` placeholder.
   - Rejected guessing unknown clinical drug names or non-`%` HbA1c unit conversions (`mmol/mol`, etc.); unmapped drugs stay `NULL` (`unmapped`) and non-`%` HbA1c observations are explicitly rejected into the ledger.
4. **Independent cross-check:** Computed the primary research question (`66`) independently with stdlib Python CSV parsing and verified it against the DuckDB SQL pipeline output (see `NEURO.md` for final verified run numbers).
5. **Explicit honesty on auth:** Documented clearly in API OpenAPI metadata, `/api/health`, dashboard UI, and `PRIVACY.md` that user authentication is not implemented in this hackathon prototype.
