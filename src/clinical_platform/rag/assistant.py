from __future__ import annotations

import math
import re
import time
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from clinical_platform.queries.templates import execute_template

TOKEN_RE = re.compile(r"[a-z0-9_]+")
STOPWORDS = frozenset(
    {
        "the", "a", "an", "is", "are", "was", "were", "in", "on", "of", "to", "for",
        "and", "or", "with", "by", "as", "at", "from", "this", "that", "how", "what",
        "why", "when", "where", "who", "do", "does", "did", "can", "could", "should",
        "me", "my", "our", "your", "be", "it", "if", "not", "all", "any", "about",
        "tell", "show", "explain", "give", "please", "many",
    }
)

# Domain synonym expansion keeps retrieval sharp without any external embedding model.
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
    "docs/ARCHITECTURE.md",
    "docs/DATA_DICTIONARY.md",
    "docs/PRIVACY.md",
    "docs/AI_USAGE_LOG.md",
)


@dataclass(frozen=True)
class DocChunk:
    doc_path: str
    heading: str
    text: str
    tokens: tuple[str, ...]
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
        # Cap individual chunk length so citations stay focused and readable.
        snippet = text[:900].strip()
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


class DocsRagEngine:
    """Local BM25 RAG engine strictly over project markdown documentation.

    Never indexes patient records, CSVs, Parquet layers, or DuckDB rows.
    Routes numeric cohort questions to approved deterministic DuckDB templates.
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
            "mode": "local_bm25_docs_rag",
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
                score += idf * (freq * (k1 + 1.0)) / denom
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

    def _detect_approved_query(self, question: str) -> tuple[str, dict[str, Any]] | None:
        q = question.lower()
        asks_count = any(w in q for w in ("how many", "count", "number of", "total patients", "result", "answer"))
        if not asks_count:
            return None

        if "metformin" in q and ("hba1c" in q or "a1c" in q or "5.7" in q):
            return ("metformin_hba1c", {})
        if "prediabetes" in q or "15777000" in q:
            return ("count_by_condition", {"code": "15777000"})
        if "diabetes" in q or "44054006" in q:
            return ("count_by_condition", {"code": "44054006"})
        if "metformin" in q:
            return ("count_by_generic_drug", {"generic_name": "metformin"})
        if "lisinopril" in q:
            return ("count_by_generic_drug", {"generic_name": "lisinopril"})
        if "warfarin" in q:
            return ("count_by_generic_drug", {"generic_name": "warfarin"})

        # Numeric HbA1c threshold detection (e.g. "how many patients hba1c > 6.5")
        if "hba1c" in q or "a1c" in q:
            m = re.search(r"(?:>|above|over|greater than)\s*(\d+(?:\.\d+)?)", q)
            if m:
                return (
                    "count_by_lab_threshold",
                    {"loinc_code": "4548-4", "unit": "%", "min_value": float(m.group(1))},
                )
        return None

    def answer(
        self,
        question: str,
        db_path: Path,
        min_cohort_size: int = 10,
        audit_log_path: Path | None = None,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        sources = self.retrieve(question, top_k=3)
        routed = self._detect_approved_query(question)
        query_result: dict[str, Any] | None = None
        intent = "documentation_rag"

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

        parts: list[str] = []
        if query_result is not None:
            if query_result["suppressed"]:
                parts.append(
                    f"Based on the approved SQL template **`{query_result['template_id']}`**, the result is "
                    f"**suppressed (`{query_result['display_count']}`)** because fewer than "
                    f"{query_result['suppression_threshold']} distinct patients matched."
                )
            else:
                parts.append(
                    f"Based on the approved SQL template **`{query_result['template_id']}`**, there are "
                    f"**{query_result['display_count']} distinct patients** "
                    f"(server-enforced privacy threshold ≥ {query_result['suppression_threshold']})."
                )

        if sources:
            top = sources[0]
            clean_excerpt = " ".join(top["excerpt"].split())
            if query_result is None:
                parts.append(f"From **`{top['doc_path']}` → {top['heading']}**:\n\n{clean_excerpt}")
                if len(sources) > 1:
                    refs = ", ".join(f"`{s['doc_path']}` ({s['heading']})" for s in sources[1:])
                    parts.append(f"Related references: {refs}.")
            else:
                parts.append(
                    f"Definition reference (`{top['doc_path']}` → {top['heading']}): {clean_excerpt[:240]}"
                )
        elif query_result is None:
            parts.append(
                "I couldn't find a matching passage in the project documentation. "
                "Try asking about the metformin-HbA1c cohort rules, SNOMED/LOINC codes, "
                "data-quality rejections, HMAC pseudonymization, date shifting, or API endpoints."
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
