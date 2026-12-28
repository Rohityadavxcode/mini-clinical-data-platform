from __future__ import annotations

import json
import math
import re
import time
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import duckdb

from clinical_platform.pipeline.mappings import RXNORM_GENERIC_MAP
from clinical_platform.queries.templates import execute_template, get_population_analytics

TOKEN_RE = re.compile(r"[a-z0-9_]+")
STOPWORDS = frozenset(
    {
        "the", "a", "an", "is", "are", "was", "were", "in", "on", "of", "to", "for",
        "and", "or", "with", "by", "as", "at", "from", "this", "that", "how", "what",
        "why", "when", "where", "who", "do", "does", "did", "can", "could", "should",
        "me", "my", "our", "your", "be", "it", "if", "not", "all", "any", "about",
        "tell", "show", "explain", "give", "please", "many", "kya", "hai", "hain",
        "ka", "ki", "ke", "ko", "se", "mein", "me", "batao", "btao", "kro", "karo",
    }
)

# Domain synonym expansion (English + Hinglish) keeps retrieval sharp without external APIs.
SYNONYMS: dict[str, tuple[str, ...]] = {
    "diabetes": ("44054006", "snomed", "t2d", "type"),
    "hba1c": ("4548", "a1c", "hemoglobin", "loinc", "unit"),
    "metformin": ("860975", "rxnorm", "generic", "drug"),
    "privacy": ("hmac", "pseudonym", "pseudonymization", "suppression", "pii", "differencing"),
    "shift": ("invariance", "date", "offset", "hmac"),
    "duplicate": ("dedup", "deduplication", "rejected", "ledger"),
    "pipeline": ("medallion", "bronze", "silver", "gold", "etl", "ingest"),
    "api": ("fastapi", "endpoint", "template", "cors", "sql"),
    "suppression": ("threshold", "10", "small", "cohort", "mask"),
    "bad": ("invalid", "impossible", "orphan", "unknown", "unsupported"),
    "kitne": ("count", "total", "patients"),
    "kaise": ("architecture", "workflow", "how"),
    "kyu": ("why", "design", "limits"),
    "drug": ("medication", "rxnorm", "generic"),
    "medicine": ("medication", "rxnorm", "generic"),
    "lab": ("observation", "loinc", "hba1c", "unit"),
}

DOCS_TO_INDEX = (
    "README.md",
    "prd.md",
    "architecture.md",
    "rule.md",
    "design.md",
    "phases.md",
    "memory.md",
    "NEURO.md",
    "CHANGELOG.md",
    "TASKS.md",
    "docs/ARCHITECTURE.md",
    "docs/DATA_DICTIONARY.md",
    "docs/PRIVACY.md",
    "docs/AI_USAGE_LOG.md",
)

GENERIC_DRUG_NAMES = tuple(sorted(set(RXNORM_GENERIC_MAP.values()), key=len, reverse=True))

PRIVACY_REFUSAL_PATTERNS = (
    re.compile(r"\b(ssn|passport|driver'?s?\s+licen[sc]e|home\s+address|phone\s+number|email)\b"),
    re.compile(r"\b(patient\s+name|first\s+name|last\s+name|list\s+patients?|show\s+(all\s+)?patients?)\b"),
    re.compile(r"\b(raw\s+id|original\s+id|unhash|decrypt\s+id|re-?identify|reverse\s+hmac)\b"),
    re.compile(r"\b(select\s+\*|drop\s+table|delete\s+from|raw\s+sql|arbitrary\s+sql)\b"),
    re.compile(r"\b(hmac\s+secret|api\s+key|password|\.env)\b"),
    re.compile(r"\b(ek\s+patient|single\s+patient\s+(details?|record|info)|individual\s+record)\b"),
)


@dataclass(frozen=True)
class DocChunk:
    doc_path: str
    heading: str
    text: str
    tokens: tuple[str, ...]
    heading_tokens: frozenset[str]
    tf: dict[str, int]


def _tokenize(text: str, expand: bool = False) -> list[str]:
    raw = [t for t in TOKEN_RE.findall(text.lower()) if len(t) > 1 and t not in STOPWORDS]
    if not expand:
        return raw
    out = list(raw)
    for tok in raw:
        if tok in SYNONYMS:
            out.extend(SYNONYMS[tok])
    return out


def _split_markdown_chunks(doc_path: str, content: str) -> list[DocChunk]:
    chunks: list[DocChunk] = []
    current_heading = "Overview"
    buffer: list[str] = []

    def flush() -> None:
        text = "\n".join(buffer).strip()
        if len(text) < 40:
            return
        snippet = text[:900].strip()
        h_toks = frozenset(_tokenize(f"{doc_path} {current_heading}"))
        toks = _tokenize(f"{doc_path} {current_heading} {snippet}")
        if not toks:
            return
        counts = Counter(toks)
        chunks.append(
            DocChunk(
                doc_path=doc_path,
                heading=current_heading,
                text=snippet,
                tokens=tuple(toks),
                heading_tokens=h_toks,
                tf=dict(counts),
            )
        )

    for line in content.splitlines():
        if line.startswith("#"):
            flush()
            buffer = []
            current_heading = line.lstrip("#").strip() or "Section"
        else:
            buffer.append(line)
    flush()
    return chunks


def _fmt_bucket_list(buckets: list[dict[str, Any]], max_items: int = 8) -> str:
    parts: list[str] = []
    for b in buckets[:max_items]:
        tag = f"{b['display_count']} (suppressed)" if b.get("suppressed") else b["display_count"]
        parts.append(f"- **{b['label']}**: `{tag}`")
    return "\n".join(parts)


class DocsRagEngine:
    """Hybrid Real-Time RAG Router over docs, live DuckDB aggregates, and quality reports.

    Strict privacy guarantees:
    - Never indexes patient records, CSVs, Parquet rows, or secrets.
    - Never generates arbitrary LLM SQL.
    - Refuses PII/row-level/SQL-injection prompts immediately.
    - Routes numeric cohort, population analytics, and quality questions to live
      server-side handlers with `<min_cohort_size` suppression enforced.
    """

    def __init__(self, repo_root: Path) -> None:
        self.repo_root = repo_root
        self.chunks: list[DocChunk] = []
        self.indexed_files: list[str] = []
        self._doc_freq: dict[str, int] = {}
        self._avg_len: float = 1.0
        self.reload()

    def reload(self) -> None:
        all_chunks: list[DocChunk] = []
        loaded_files: list[str] = []
        for rel in DOCS_TO_INDEX:
            path = self.repo_root / rel
            if path.exists() and path.is_file():
                content = path.read_text(encoding="utf-8", errors="ignore")
                file_chunks = _split_markdown_chunks(rel, content)
                if file_chunks:
                    loaded_files.append(rel)
                    all_chunks.extend(file_chunks)

        df: dict[str, int] = Counter()
        total_len = 0
        for chunk in all_chunks:
            total_len += len(chunk.tokens)
            for term in set(chunk.tokens):
                df[term] += 1

        self.chunks = all_chunks
        self.indexed_files = loaded_files
        self._doc_freq = dict(df)
        self._avg_len = (total_len / len(all_chunks)) if all_chunks else 1.0

    def status(self) -> dict[str, Any]:
        return {
            "ready": len(self.chunks) > 0,
            "mode": "hybrid_realtime_docs_and_sql_rag",
            "documents_indexed": len(self.indexed_files),
            "chunks_indexed": len(self.chunks),
            "files": self.indexed_files,
            "patient_records_indexed": False,
            "llm_sql_generation": False,
        }

    def retrieve(self, query: str, top_k: int = 3) -> list[dict[str, Any]]:
        if not self.chunks:
            return []
        q_tokens = set(_tokenize(query, expand=True))
        if not q_tokens:
            return []

        n_docs = len(self.chunks)
        k1 = 1.5
        b = 0.75
        scored: list[tuple[float, DocChunk]] = []

        for chunk in self.chunks:
            dl = len(chunk.tokens)
            score = 0.0
            for term in q_tokens:
                freq = chunk.tf.get(term, 0)
                if freq == 0:
                    continue
                df = self._doc_freq.get(term, 0)
                idf = math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5))
                denom = freq + k1 * (1.0 - b + b * dl / self._avg_len)
                boost = 1.8 if term in chunk.heading_tokens else 1.0
                score += boost * idf * (freq * (k1 + 1.0)) / denom
            if score > 0:
                scored.append((score, chunk))

        scored.sort(key=lambda pair: pair[0], reverse=True)
        return [
            {
                "doc_path": ch.doc_path,
                "heading": ch.heading,
                "score": round(sc, 3),
                "excerpt": ch.text[:360] + ("..." if len(ch.text) > 360 else ""),
            }
            for sc, ch in scored[:top_k]
        ]

    def _is_privacy_refusal(self, question: str) -> bool:
        q = question.lower()
        # Allow legitimate questions explaining how HMAC/secrets/SQL blocking *work*.
        if any(p in q for p in ("how does", "how do", "explain", "kaise", "what is")):
            if not any(bad in q for bad in ("select *", "drop table", "show me ssn", "give me ssn", "patient name")):
                return False
        return any(pat.search(q) for pat in PRIVACY_REFUSAL_PATTERNS)

    def _lookup_condition_by_name(self, db_path: Path, q: str) -> str | None:
        if not db_path.exists():
            return None
        keywords = {
            "prediabetes": "15777000",
            "diabetes": "44054006",
            "obesity": "162864005",
            "anemia": "271737000",
            "sinusitis": "444814009",
            "pharyngitis": "195662009",
        }
        for kw, code in keywords.items():
            if kw in q:
                return code
        # Fallback: match any significant word against top conditions in Gold DuckDB
        words = [w for w in TOKEN_RE.findall(q) if len(w) >= 5 and w not in STOPWORDS]
        if not words:
            return None
        conn = duckdb.connect(str(db_path), read_only=True)
        try:
            for w in words[:4]:
                row = conn.execute(
                    """
                    SELECT code
                    FROM conditions
                    WHERE lower(description) LIKE ?
                    GROUP BY code
                    ORDER BY COUNT(DISTINCT patient_pid) DESC
                    LIMIT 1
                    """,
                    [f"%{w}%"],
                ).fetchone()
                if row:
                    return str(row[0])
        except Exception:
            return None
        finally:
            conn.close()
        return None

    def _detect_approved_query(self, question: str, db_path: Path) -> tuple[str, dict[str, Any]] | None:
        q = question.lower()
        asks_count = any(
            w in q
            for w in (
                "how many", "count", "number of", "total patients", "patients with",
                "patients have", "patients on", "patients taking", "kitne", "kitna",
                "result", "answer",
            )
        )
        if not asks_count:
            return None

        # Primary hackathon cohort question
        if "metformin" in q and ("hba1c" in q or "a1c" in q or "5.7" in q):
            return ("metformin_hba1c", {})

        # Numeric HbA1c threshold (e.g. "hba1c > 6.5", "a1c above 9.5")
        if "hba1c" in q or "a1c" in q:
            m = re.search(r"(?:>|above|over|greater than|zyada|se upar)\s*(\d+(?:\.\d+)?)", q)
            if m:
                return (
                    "count_by_lab_threshold",
                    {"loinc_code": "4548-4", "unit": "%", "min_value": float(m.group(1))},
                )

        # Explicit SNOMED code (digits 6-18 long)
        snomed_match = re.search(r"\b(\d{6,18})\b", q)
        if snomed_match:
            return ("count_by_condition", {"code": snomed_match.group(1)})

        # Any known normalized generic drug from our verified RxNorm map
        for drug in GENERIC_DRUG_NAMES:
            if drug in q:
                return ("count_by_generic_drug", {"generic_name": drug})

        # Condition name match (fast keyword map + DuckDB fallback)
        cond_code = self._lookup_condition_by_name(db_path, q)
        if cond_code:
            return ("count_by_condition", {"code": cond_code})

        return None

    def _detect_analytics_answer(
        self, question: str, db_path: Path, min_cohort_size: int
    ) -> str | None:
        if not db_path.exists():
            return None
        q = question.lower()
        triggers = (
            "gender", "male", "female", "age", "race", "ethnicity", "marital",
            "alive", "deceased", "death", "vital", "polypharmacy", "avg drug",
            "average drug", "average medication", "top condition", "comorbidit",
            "top drug", "top medication", "hba1c band", "hba1c distribution",
            "mean hba1c", "average hba1c", "demographic", "breakdown",
        )
        if not any(t in q for t in triggers):
            return None

        cohort = "all"
        cohort_label = "All Patients"
        if "qualifying" in q or "5.7" in q:
            cohort = "qualifying_hba1c"
            cohort_label = "Qualifying HbA1c > 5.7% Cohort"
        elif "metformin" in q and "diabetes" in q:
            cohort = "diabetes_metformin"
            cohort_label = "Adult Diabetes + Metformin Cohort"

        data = get_population_analytics(db_path, cohort=cohort, min_cohort_size=min_cohort_size)
        demo = data["demographics"]
        clin = data["clinical"]
        summ = data["summary"]
        lines = [f"**Live Population Analytics — {cohort_label}** (total `{summ['total_patients']['display_count']}`, floor ≥ {min_cohort_size}):"]

        if any(t in q for t in ("gender", "male", "female")):
            lines.append("**Gender:**\n" + _fmt_bucket_list(demo["gender"]))
        if any(t in q for t in ("age",)):
            lines.append("**Age bands:**\n" + _fmt_bucket_list(demo["age_bands"]))
        if any(t in q for t in ("race",)):
            lines.append("**Race (with live `<10` suppression):**\n" + _fmt_bucket_list(demo["race"]))
        if any(t in q for t in ("ethnicity",)):
            lines.append("**Ethnicity:**\n" + _fmt_bucket_list(demo["ethnicity"]))
        if any(t in q for t in ("marital",)):
            lines.append("**Marital status:**\n" + _fmt_bucket_list(demo["marital"]))
        if any(t in q for t in ("alive", "deceased", "death", "vital")):
            lines.append("**Vital status:**\n" + _fmt_bucket_list(demo["vital_status"]))
        if any(t in q for t in ("hba1c band", "hba1c distribution", "mean hba1c", "average hba1c")):
            mean_str = f"Mean HbA1c: **{summ['avg_hba1c_pct']}%**" if summ["avg_hba1c_pct"] is not None else "Mean HbA1c: suppressed"
            lines.append(f"{mean_str}\n**HbA1c control bands:**\n" + _fmt_bucket_list(clin["hba1c_bands"]))
        if any(t in q for t in ("polypharmacy", "avg drug", "average drug", "average medication")):
            lines.append(
                f"Average distinct generic drugs/patient: **`{summ['avg_distinct_drugs']}`**\n"
                + _fmt_bucket_list(clin["polypharmacy"])
            )
        if any(t in q for t in ("top condition", "comorbidit")):
            lines.append("**Top diagnoses / comorbidities:**\n" + _fmt_bucket_list(clin["top_conditions"], 6))
        if any(t in q for t in ("top drug", "top medication")):
            lines.append("**Top normalized generic medications:**\n" + _fmt_bucket_list(clin["top_medications"], 6))
        if len(lines) == 1:
            # Generic demographics request
            lines.append("**Gender:**\n" + _fmt_bucket_list(demo["gender"]))
            lines.append("**Vital status:**\n" + _fmt_bucket_list(demo["vital_status"]))
            lines.append("**Race:**\n" + _fmt_bucket_list(demo["race"]))
        return "\n\n".join(lines)

    def _detect_quality_answer(self, question: str, reports_dir: Path | None) -> str | None:
        if reports_dir is None:
            return None
        q_path = reports_dir / "quality_summary.json"
        if not q_path.exists():
            return None
        q = question.lower()
        triggers = (
            "duplicate", "rejected", "rejection", "accepted", "input row", "total row",
            "inverted date", "stop_before_start", "invalid date", "unknown patient",
            "blank", "null", "missing cell", "unmapped drug", "quality report",
            "run id", "date shift", "bad date", "bad-date", "anomal",
        )
        if not any(t in q for t in triggers):
            return None
        # Let conceptual "how does date shifting work" stay in docs RAG if asking explanation only
        if ("explain" in q or "how does" in q) and not any(w in q for w in ("found", "count", "how many", "kitne", "enabled", "status")):
            return None

        report = json.loads(q_path.read_text(encoding="utf-8"))
        totals = report.get("totals", {})
        med_norm = report.get("tables", {}).get("medications", {}).get("drug_normalization", {})
        return (
            f"**Live Quality & Pipeline Telemetry (run `{report.get('run_id')}`):**\n\n"
            f"- **Input rows:** `{totals.get('input_rows', 0):,}`\n"
            f"- **Accepted → Gold:** `{totals.get('accepted_rows', 0):,}`\n"
            f"- **Total rejected (logged with reason):** `{totals.get('rejected_rows', 0):,}`\n"
            f"- **Duplicate rows caught:** `{totals.get('duplicate_rows', 0):,}`\n"
            f"- **Inverted dates (`STOP < START`):** `{totals.get('inverted_dates', 0):,}`\n"
            f"- **Invalid dates / Unknown patients / Unsupported HbA1c units:** "
            f"`{totals.get('invalid_dates', 0)}` / `{totals.get('unknown_patients', 0)}` / `{totals.get('unsupported_units', 0)}`\n"
            f"- **Blank source cells audited:** `{totals.get('missing_source_cells', 0):,}`\n"
            f"- **Drug normalization:** `{med_norm.get('rxnorm_map', 0):,}` RxNorm mapped · `{med_norm.get('unmapped', 0):,}` left unmapped (`NULL`)\n"
            f"- **Date shifting enabled:** `{report.get('date_shift_enabled', False)}`"
        )

    def answer(
        self,
        question: str,
        db_path: Path,
        min_cohort_size: int = 10,
        audit_log_path: Path | None = None,
        reports_dir: Path | None = None,
    ) -> dict[str, Any]:
        started = time.perf_counter()

        # 1. Hard privacy / SQL safety refusal first.
        if self._is_privacy_refusal(question):
            elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
            return {
                "question": question,
                "intent": "privacy_refusal",
                "answer": (
                    "**Blocked by Privacy Policy:** I cannot return individual patient records, "
                    "names, SSNs, addresses, raw/original IDs, HMAC secrets, or arbitrary SQL.\n\n"
                    "Try asking an **aggregate question** instead (e.g., *\"How many patients have diabetes?\"*, "
                    "*\"Show HbA1c control bands\"*, or *\"How many duplicate rows were caught?\"*)."
                ),
                "sources": self.retrieve("privacy suppression pii arbitrary sql", top_k=2),
                "query_result": None,
                "elapsed_ms": elapsed_ms,
                "patient_records_indexed": False,
            }

        sources = self.retrieve(question, top_k=3)
        routed = self._detect_approved_query(question, db_path)
        query_result: dict[str, Any] | None = None
        intent = "documentation_rag"
        parts: list[str] = []

        # 2. Live approved SQL count query
        if routed is not None and db_path.exists():
            tmpl_id, params = routed
            query_result = execute_template(
                db_path=db_path,
                template_id=tmpl_id,
                params=params,
                min_cohort_size=min_cohort_size,
                audit_log_path=audit_log_path,
                actor="rag_assistant_router",
            )
            intent = "approved_sql_template"
            if query_result["suppressed"]:
                parts.append(
                    f"Based on the live approved SQL template **`{query_result['template_id']}`**, the result is "
                    f"**suppressed (`{query_result['display_count']}`)** because fewer than "
                    f"{query_result['suppression_threshold']} distinct patients matched."
                )
            else:
                parts.append(
                    f"Based on the live approved SQL template **`{query_result['template_id']}`**, there are "
                    f"**{query_result['display_count']} distinct patients** "
                    f"(server-enforced privacy threshold ≥ {query_result['suppression_threshold']})."
                )

        # 3. Live population analytics summary
        if query_result is None:
            analytics_answer = self._detect_analytics_answer(question, db_path, min_cohort_size)
            if analytics_answer:
                intent = "live_analytics"
                parts.append(analytics_answer)

        # 4. Live data-quality telemetry report
        if intent == "documentation_rag":
            eff_reports_dir = reports_dir or (db_path.parent / "reports")
            quality_answer = self._detect_quality_answer(question, eff_reports_dir)
            if quality_answer:
                intent = "live_quality_report"
                parts.append(quality_answer)

        # 5. Documentation RAG context / citations
        if sources:
            top = sources[0]
            clean_excerpt = " ".join(top["excerpt"].split())
            if intent == "documentation_rag":
                parts.append(f"From **`{top['doc_path']}` → {top['heading']}**:\n\n{clean_excerpt}")
                if len(sources) > 1:
                    refs = ", ".join(f"`{s['doc_path']}` ({s['heading']})" for s in sources[1:])
                    parts.append(f"Related references: {refs}.")
            else:
                parts.append(
                    f"Docs reference (`{top['doc_path']}` → {top['heading']}): {clean_excerpt[:220]}"
                )
        elif not parts:
            parts.append(
                "I couldn't find a matching answer in the live store or documentation. "
                "Try asking about cohort counts (`HbA1c > 6.5%`, `diabetes`, `lisinopril`), "
                "population analytics (`gender`, `age`, `polypharmacy`, `HbA1c bands`), "
                "data quality (`duplicates`, `inverted dates`), or privacy controls."
            )

        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        return {
            "question": question,
            "intent": intent,
            "answer": "\n\n".join(parts),
            "sources": sources,
            "query_result": query_result,
            "elapsed_ms": elapsed_ms,
            "patient_records_indexed": False,
        }
