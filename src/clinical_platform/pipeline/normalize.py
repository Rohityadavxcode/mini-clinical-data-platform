from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import duckdb

from clinical_platform.config import HBA1C_LOINC_CODE, HBA1C_TARGET_UNIT
from clinical_platform.pipeline.mappings import (
    EXPLICIT_GENERIC_KEYWORDS,
    EXPECTED_COLUMNS,
    RXNORM_GENERIC_MAP,
)

# Calendar date regex: YYYY-MM-DD or ISO-8601 timestamp starting with YYYY-MM-DD.
# We deliberately keep the literal calendar date as written (no timezone shift).
ISO_CALENDAR_DATE_RE = (
    r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$"
)


@dataclass(frozen=True)
class NormalizedResult:
    silver_paths: dict[str, Path]
    rejection_paths: dict[str, Path]
    quality_summary: dict[str, Any]


def _qstr(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _qident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _parse_date_sql(col_expr: str) -> str:
    return (
        f"CASE WHEN {col_expr} IS NOT NULL "
        f"AND regexp_matches(trim({col_expr}), {_qstr(ISO_CALENDAR_DATE_RE)}) "
        f"THEN TRY_CAST(substr(trim({col_expr}), 1, 10) AS DATE) "
        f"ELSE NULL END"
    )


def _count_nulls(conn: duckdb.DuckDBPyConnection, parquet_path: Path, cols: tuple[str, ...]) -> dict[str, int]:
    exprs = ", ".join(
        f"SUM(CASE WHEN {_qident(c)} IS NULL OR trim({_qident(c)}) = '' THEN 1 ELSE 0 END)"
        for c in cols
    )
    row = conn.execute(f"SELECT {exprs} FROM read_parquet({_qstr(str(parquet_path))})").fetchone()
    return {c: int(row[i] or 0) for i, c in enumerate(cols) if int(row[i] or 0) > 0}


def _rejection_breakdown(conn: duckdb.DuckDBPyConnection, rejection_path: Path) -> dict[str, int]:
    rows = conn.execute(
        f"""
        SELECT rejection_reason, COUNT(*) AS cnt
        FROM read_parquet({_qstr(str(rejection_path))})
        GROUP BY rejection_reason
        ORDER BY cnt DESC, rejection_reason
        """
    ).fetchall()
    return {str(reason): int(cnt) for reason, cnt in rows}


def _build_drug_mapping_table(conn: duckdb.DuckDBPyConnection) -> None:
    conn.execute("DROP TABLE IF EXISTS _rxnorm_map")
    conn.execute("CREATE TEMP TABLE _rxnorm_map (code VARCHAR PRIMARY KEY, generic_name VARCHAR)")
    conn.executemany(
        "INSERT INTO _rxnorm_map VALUES (?, ?)",
        list(RXNORM_GENERIC_MAP.items()),
    )


def _keyword_case_sql(desc_expr: str) -> str:
    whens = " ".join(
        f"WHEN contains(lower({desc_expr}), {_qstr(kw)}) THEN {_qstr(generic)}"
        for kw, generic in EXPLICIT_GENERIC_KEYWORDS
    )
    return f"CASE {whens} ELSE NULL END"


def _normalize_patients(
    conn: duckdb.DuckDBPyConnection,
    bronze_path: Path,
    silver_path: Path,
    rejection_path: Path,
) -> dict[str, Any]:
    cols = EXPECTED_COLUMNS["patients"]
    dup_partition = ", ".join(f"COALESCE({_qident(c)}, '__NULL__')" for c in cols)
    src = _qstr(str(bronze_path))
    birth_sql = _parse_date_sql("BIRTHDATE")
    death_sql = _parse_date_sql("DEATHDATE")

    conn.execute("DROP TABLE IF EXISTS _patients_staged")
    conn.execute(
        f"""
        CREATE TEMP TABLE _patients_staged AS
        WITH ranked AS (
            SELECT
                *,
                row_number() OVER (PARTITION BY {dup_partition} ORDER BY _source_row) AS _dup_rn,
                {birth_sql} AS _birth_date,
                {death_sql} AS _death_date
            FROM read_parquet({src})
        ),
        id_ranked AS (
            SELECT
                *,
                row_number() OVER (
                    PARTITION BY COALESCE(trim(Id), '__NULL__')
                    ORDER BY CASE WHEN _dup_rn = 1 THEN 0 ELSE 1 END, _source_row
                ) AS _id_rn
            FROM ranked
        )
        SELECT
            *,
            CASE
                WHEN _dup_rn > 1 THEN 'duplicate_row'
                WHEN Id IS NULL OR trim(Id) = '' THEN 'missing_patient_id'
                WHEN _id_rn > 1 THEN 'duplicate_patient_id'
                WHEN BIRTHDATE IS NULL OR trim(BIRTHDATE) = '' THEN 'missing_birth_date'
                WHEN _birth_date IS NULL THEN 'invalid_birth_date'
                WHEN DEATHDATE IS NOT NULL AND trim(DEATHDATE) <> '' AND _death_date IS NULL THEN 'invalid_death_date'
                WHEN _death_date IS NOT NULL AND _birth_date > _death_date THEN 'birth_after_death'
                ELSE NULL
            END AS rejection_reason
        FROM id_ranked
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                trim(Id) AS raw_patient_id,
                _birth_date AS birth_date,
                _death_date AS death_date,
                NULLIF(trim(MARITAL), '') AS marital,
                NULLIF(trim(RACE), '') AS race,
                NULLIF(trim(ETHNICITY), '') AS ethnicity,
                NULLIF(trim(GENDER), '') AS gender,
                NULLIF(trim(STATE), '') AS state,
                _source_file,
                _source_row
            FROM _patients_staged
            WHERE rejection_reason IS NULL
        ) TO {_qstr(str(silver_path))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    # Rejection ledger deliberately omits PII (names, addresses, SSN, etc.).
    conn.execute(
        f"""
        COPY (
            SELECT
                _source_file,
                _source_row,
                rejection_reason,
                CASE
                    WHEN rejection_reason = 'invalid_birth_date' THEN BIRTHDATE
                    WHEN rejection_reason = 'invalid_death_date' THEN DEATHDATE
                    WHEN rejection_reason = 'birth_after_death' THEN BIRTHDATE || '>' || DEATHDATE
                    ELSE NULL
                END AS field_detail
            FROM _patients_staged
            WHERE rejection_reason IS NOT NULL
            ORDER BY _source_row
        ) TO {_qstr(str(rejection_path))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    conn.execute("DROP TABLE IF EXISTS _valid_patients")
    conn.execute(
        f"""
        CREATE TEMP TABLE _valid_patients AS
        SELECT DISTINCT raw_patient_id FROM read_parquet({_qstr(str(silver_path))})
        """
    )

    return {
        "input_rows": int(conn.execute("SELECT COUNT(*) FROM _patients_staged").fetchone()[0]),
        "accepted_rows": int(conn.execute(f"SELECT COUNT(*) FROM read_parquet({_qstr(str(silver_path))})").fetchone()[0]),
        "rejected_rows": int(conn.execute(f"SELECT COUNT(*) FROM read_parquet({_qstr(str(rejection_path))})").fetchone()[0]),
        "null_counts": _count_nulls(conn, bronze_path, cols),
        "rejections_by_reason": _rejection_breakdown(conn, rejection_path),
    }


def _normalize_conditions(
    conn: duckdb.DuckDBPyConnection,
    bronze_path: Path,
    silver_path: Path,
    rejection_path: Path,
) -> dict[str, Any]:
    cols = EXPECTED_COLUMNS["conditions"]
    dup_partition = ", ".join(f"COALESCE(c.{_qident(c)}, '__NULL__')" for c in cols)
    start_sql = _parse_date_sql("c.START")
    stop_sql = _parse_date_sql("c.STOP")

    conn.execute("DROP TABLE IF EXISTS _conditions_staged")
    conn.execute(
        f"""
        CREATE TEMP TABLE _conditions_staged AS
        WITH ranked AS (
            SELECT
                c.*,
                row_number() OVER (PARTITION BY {dup_partition} ORDER BY c._source_row) AS _dup_rn,
                {start_sql} AS _start_date,
                {stop_sql} AS _stop_date,
                vp.raw_patient_id AS _matched_pid
            FROM read_parquet({_qstr(str(bronze_path))}) c
            LEFT JOIN _valid_patients vp ON trim(c.PATIENT) = vp.raw_patient_id
        )
        SELECT
            *,
            CASE
                WHEN _dup_rn > 1 THEN 'duplicate_row'
                WHEN PATIENT IS NULL OR trim(PATIENT) = '' THEN 'missing_patient_id'
                WHEN _matched_pid IS NULL THEN 'unknown_patient'
                WHEN START IS NULL OR trim(START) = '' THEN 'missing_start_date'
                WHEN _start_date IS NULL THEN 'invalid_start_date'
                WHEN STOP IS NOT NULL AND trim(STOP) <> '' AND _stop_date IS NULL THEN 'invalid_stop_date'
                WHEN _stop_date IS NOT NULL AND _start_date > _stop_date THEN 'stop_before_start'
                WHEN CODE IS NULL OR trim(CODE) = '' THEN 'missing_code'
                ELSE NULL
            END AS rejection_reason
        FROM ranked
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                trim(PATIENT) AS raw_patient_id,
                NULLIF(trim(ENCOUNTER), '') AS raw_encounter_id,
                _start_date AS start_date,
                _stop_date AS stop_date,
                trim(CODE) AS code,
                NULLIF(trim(DESCRIPTION), '') AS description,
                _source_file,
                _source_row
            FROM _conditions_staged
            WHERE rejection_reason IS NULL
        ) TO {_qstr(str(silver_path))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                _source_file,
                _source_row,
                rejection_reason,
                CASE
                    WHEN rejection_reason = 'invalid_start_date' THEN START
                    WHEN rejection_reason = 'invalid_stop_date' THEN STOP
                    WHEN rejection_reason = 'stop_before_start' THEN START || '>' || STOP
                    ELSE NULL
                END AS field_detail
            FROM _conditions_staged
            WHERE rejection_reason IS NOT NULL
            ORDER BY _source_row
        ) TO {_qstr(str(rejection_path))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    return {
        "input_rows": int(conn.execute("SELECT COUNT(*) FROM _conditions_staged").fetchone()[0]),
        "accepted_rows": int(conn.execute(f"SELECT COUNT(*) FROM read_parquet({_qstr(str(silver_path))})").fetchone()[0]),
        "rejected_rows": int(conn.execute(f"SELECT COUNT(*) FROM read_parquet({_qstr(str(rejection_path))})").fetchone()[0]),
        "null_counts": _count_nulls(conn, bronze_path, cols),
        "rejections_by_reason": _rejection_breakdown(conn, rejection_path),
    }


def _normalize_medications(
    conn: duckdb.DuckDBPyConnection,
    bronze_path: Path,
    silver_path: Path,
    rejection_path: Path,
) -> dict[str, Any]:
    cols = EXPECTED_COLUMNS["medications"]
    dup_partition = ", ".join(f"COALESCE(m.{_qident(c)}, '__NULL__')" for c in cols)
    start_sql = _parse_date_sql("m.START")
    stop_sql = _parse_date_sql("m.STOP")
    kw_sql = _keyword_case_sql("COALESCE(m.DESCRIPTION, '')")

    conn.execute("DROP TABLE IF EXISTS _medications_staged")
    conn.execute(
        f"""
        CREATE TEMP TABLE _medications_staged AS
        WITH ranked AS (
            SELECT
                m.*,
                row_number() OVER (PARTITION BY {dup_partition} ORDER BY m._source_row) AS _dup_rn,
                {start_sql} AS _start_date,
                {stop_sql} AS _stop_date,
                vp.raw_patient_id AS _matched_pid,
                rm.generic_name AS _mapped_generic,
                {kw_sql} AS _keyword_generic
            FROM read_parquet({_qstr(str(bronze_path))}) m
            LEFT JOIN _valid_patients vp ON trim(m.PATIENT) = vp.raw_patient_id
            LEFT JOIN _rxnorm_map rm ON trim(m.CODE) = rm.code
        )
        SELECT
            *,
            COALESCE(_mapped_generic, _keyword_generic) AS _generic_name,
            CASE
                WHEN _mapped_generic IS NOT NULL THEN 'rxnorm_map'
                WHEN _keyword_generic IS NOT NULL THEN 'explicit_ingredient_rule'
                ELSE 'unmapped'
            END AS _drug_map_status,
            CASE
                WHEN _dup_rn > 1 THEN 'duplicate_row'
                WHEN PATIENT IS NULL OR trim(PATIENT) = '' THEN 'missing_patient_id'
                WHEN _matched_pid IS NULL THEN 'unknown_patient'
                WHEN START IS NULL OR trim(START) = '' THEN 'missing_start_date'
                WHEN _start_date IS NULL THEN 'invalid_start_date'
                WHEN STOP IS NOT NULL AND trim(STOP) <> '' AND _stop_date IS NULL THEN 'invalid_stop_date'
                WHEN _stop_date IS NOT NULL AND _start_date > _stop_date THEN 'stop_before_start'
                WHEN CODE IS NULL OR trim(CODE) = '' THEN 'missing_code'
                ELSE NULL
            END AS rejection_reason
        FROM ranked
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                trim(PATIENT) AS raw_patient_id,
                NULLIF(trim(PAYER), '') AS raw_payer_id,
                NULLIF(trim(ENCOUNTER), '') AS raw_encounter_id,
                _start_date AS start_date,
                _stop_date AS stop_date,
                trim(CODE) AS rxnorm_code,
                NULLIF(trim(DESCRIPTION), '') AS raw_description,
                _generic_name AS generic_name,
                _drug_map_status AS drug_map_status,
                TRY_CAST(NULLIF(trim(DISPENSES), '') AS DOUBLE) AS dispenses,
                TRY_CAST(NULLIF(trim(TOTALCOST), '') AS DOUBLE) AS total_cost,
                NULLIF(trim(REASONCODE), '') AS reason_code,
                NULLIF(trim(REASONDESCRIPTION), '') AS reason_description,
                _source_file,
                _source_row
            FROM _medications_staged
            WHERE rejection_reason IS NULL
        ) TO {_qstr(str(silver_path))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                _source_file,
                _source_row,
                rejection_reason,
                CASE
                    WHEN rejection_reason = 'invalid_start_date' THEN START
                    WHEN rejection_reason = 'invalid_stop_date' THEN STOP
                    WHEN rejection_reason = 'stop_before_start' THEN START || '>' || STOP
                    ELSE NULL
                END AS field_detail
            FROM _medications_staged
            WHERE rejection_reason IS NOT NULL
            ORDER BY _source_row
        ) TO {_qstr(str(rejection_path))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    norm_rows = conn.execute(
        f"""
        SELECT drug_map_status, COUNT(*)
        FROM read_parquet({_qstr(str(silver_path))})
        GROUP BY drug_map_status
        """
    ).fetchall()

    return {
        "input_rows": int(conn.execute("SELECT COUNT(*) FROM _medications_staged").fetchone()[0]),
        "accepted_rows": int(conn.execute(f"SELECT COUNT(*) FROM read_parquet({_qstr(str(silver_path))})").fetchone()[0]),
        "rejected_rows": int(conn.execute(f"SELECT COUNT(*) FROM read_parquet({_qstr(str(rejection_path))})").fetchone()[0]),
        "null_counts": _count_nulls(conn, bronze_path, cols),
        "rejections_by_reason": _rejection_breakdown(conn, rejection_path),
        "drug_normalization": {str(k): int(v) for k, v in norm_rows},
    }


def _normalize_observations(
    conn: duckdb.DuckDBPyConnection,
    bronze_path: Path,
    silver_path: Path,
    rejection_path: Path,
) -> dict[str, Any]:
    cols = EXPECTED_COLUMNS["observations"]
    dup_partition = ", ".join(f"COALESCE(o.{_qident(c)}, '__NULL__')" for c in cols)
    obs_date_sql = _parse_date_sql("o.DATE")

    conn.execute("DROP TABLE IF EXISTS _observations_staged")
    conn.execute(
        f"""
        CREATE TEMP TABLE _observations_staged AS
        WITH ranked AS (
            SELECT
                o.*,
                row_number() OVER (PARTITION BY {dup_partition} ORDER BY o._source_row) AS _dup_rn,
                {obs_date_sql} AS _obs_date,
                vp.raw_patient_id AS _matched_pid,
                TRY_CAST(NULLIF(trim(o.VALUE), '') AS DOUBLE) AS _value_num
            FROM read_parquet({_qstr(str(bronze_path))}) o
            LEFT JOIN _valid_patients vp ON trim(o.PATIENT) = vp.raw_patient_id
        )
        SELECT
            *,
            CASE
                WHEN _dup_rn > 1 THEN 'duplicate_row'
                WHEN PATIENT IS NULL OR trim(PATIENT) = '' THEN 'missing_patient_id'
                WHEN _matched_pid IS NULL THEN 'unknown_patient'
                WHEN DATE IS NULL OR trim(DATE) = '' THEN 'missing_date'
                WHEN _obs_date IS NULL THEN 'invalid_date'
                WHEN CODE IS NULL OR trim(CODE) = '' THEN 'missing_code'
                WHEN VALUE IS NULL OR trim(VALUE) = '' THEN 'missing_value'
                WHEN trim(CODE) = {_qstr(HBA1C_LOINC_CODE)}
                    AND COALESCE(trim(UNITS), '') <> {_qstr(HBA1C_TARGET_UNIT)}
                    THEN 'unsupported_hba1c_unit'
                WHEN trim(CODE) = {_qstr(HBA1C_LOINC_CODE)}
                    AND (_value_num IS NULL OR isnan(_value_num) OR isinf(_value_num))
                    THEN 'non_numeric_hba1c'
                WHEN trim(CODE) = {_qstr(HBA1C_LOINC_CODE)}
                    AND (_value_num < 0 OR _value_num > 30)
                    THEN 'implausible_hba1c_value'
                ELSE NULL
            END AS rejection_reason
        FROM ranked
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                trim(PATIENT) AS raw_patient_id,
                NULLIF(trim(ENCOUNTER), '') AS raw_encounter_id,
                _obs_date AS obs_date,
                trim(CODE) AS loinc_code,
                NULLIF(trim(DESCRIPTION), '') AS description,
                trim(VALUE) AS value_raw,
                CASE WHEN lower(COALESCE(trim(TYPE), '')) = 'numeric' OR trim(CODE) = {_qstr(HBA1C_LOINC_CODE)}
                     THEN _value_num ELSE NULL END AS value_num,
                NULLIF(trim(UNITS), '') AS unit,
                NULLIF(trim(TYPE), '') AS value_type,
                _source_file,
                _source_row
            FROM _observations_staged
            WHERE rejection_reason IS NULL
        ) TO {_qstr(str(silver_path))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                _source_file,
                _source_row,
                rejection_reason,
                CASE
                    WHEN rejection_reason = 'invalid_date' THEN DATE
                    WHEN rejection_reason = 'unsupported_hba1c_unit' THEN COALESCE(UNITS, '<blank>')
                    WHEN rejection_reason IN ('non_numeric_hba1c', 'implausible_hba1c_value') THEN VALUE
                    ELSE NULL
                END AS field_detail
            FROM _observations_staged
            WHERE rejection_reason IS NOT NULL
            ORDER BY _source_row
        ) TO {_qstr(str(rejection_path))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    hba1c_stats = conn.execute(
        f"""
        SELECT COUNT(*), MIN(value_num), MAX(value_num)
        FROM read_parquet({_qstr(str(silver_path))})
        WHERE loinc_code = {_qstr(HBA1C_LOINC_CODE)}
        """
    ).fetchone()

    return {
        "input_rows": int(conn.execute("SELECT COUNT(*) FROM _observations_staged").fetchone()[0]),
        "accepted_rows": int(conn.execute(f"SELECT COUNT(*) FROM read_parquet({_qstr(str(silver_path))})").fetchone()[0]),
        "rejected_rows": int(conn.execute(f"SELECT COUNT(*) FROM read_parquet({_qstr(str(rejection_path))})").fetchone()[0]),
        "null_counts": _count_nulls(conn, bronze_path, cols),
        "rejections_by_reason": _rejection_breakdown(conn, rejection_path),
        "hba1c_accepted_rows": int(hba1c_stats[0] or 0),
        "hba1c_unit": HBA1C_TARGET_UNIT,
        "hba1c_min": float(hba1c_stats[1]) if hba1c_stats[1] is not None else None,
        "hba1c_max": float(hba1c_stats[2]) if hba1c_stats[2] is not None else None,
    }


def normalize_bronze_to_silver(
    bronze_paths: dict[str, Path],
    silver_dir: Path,
    rejections_dir: Path,
    conn: duckdb.DuckDBPyConnection,
) -> NormalizedResult:
    """Clean, validate, deduplicate, and normalize all four Bronze tables."""
    silver_dir.mkdir(parents=True, exist_ok=True)
    rejections_dir.mkdir(parents=True, exist_ok=True)
    _build_drug_mapping_table(conn)

    silver_paths = {name: silver_dir / f"{name}.parquet" for name in EXPECTED_COLUMNS}
    rejection_paths = {name: rejections_dir / f"{name}_rejected.parquet" for name in EXPECTED_COLUMNS}

    tables_summary: dict[str, Any] = {}
    tables_summary["patients"] = _normalize_patients(
        conn, bronze_paths["patients"], silver_paths["patients"], rejection_paths["patients"]
    )
    tables_summary["conditions"] = _normalize_conditions(
        conn, bronze_paths["conditions"], silver_paths["conditions"], rejection_paths["conditions"]
    )
    tables_summary["medications"] = _normalize_medications(
        conn, bronze_paths["medications"], silver_paths["medications"], rejection_paths["medications"]
    )
    tables_summary["observations"] = _normalize_observations(
        conn, bronze_paths["observations"], silver_paths["observations"], rejection_paths["observations"]
    )

    # Aggregate rollup metrics for easy reporting in API and dashboard.
    total_input = sum(t["input_rows"] for t in tables_summary.values())
    total_accepted = sum(t["accepted_rows"] for t in tables_summary.values())
    total_rejected = sum(t["rejected_rows"] for t in tables_summary.values())

    def _sum_reason(*reasons: str) -> int:
        return sum(
            t["rejections_by_reason"].get(r, 0)
            for t in tables_summary.values()
            for r in reasons
        )

    totals = {
        "input_rows": total_input,
        "accepted_rows": total_accepted,
        "rejected_rows": total_rejected,
        "duplicate_rows": _sum_reason("duplicate_row", "duplicate_patient_id"),
        "invalid_dates": _sum_reason(
            "invalid_birth_date", "invalid_death_date", "invalid_start_date", "invalid_stop_date", "invalid_date"
        ),
        "inverted_dates": _sum_reason("birth_after_death", "stop_before_start"),
        "unknown_patients": _sum_reason("unknown_patient"),
        "unsupported_units": _sum_reason("unsupported_hba1c_unit"),
        "missing_required_fields": _sum_reason(
            "missing_patient_id", "missing_birth_date", "missing_start_date", "missing_date", "missing_code", "missing_value"
        ),
        "missing_source_cells": sum(sum(t["null_counts"].values()) for t in tables_summary.values()),
    }

    return NormalizedResult(
        silver_paths=silver_paths,
        rejection_paths=rejection_paths,
        quality_summary={
            "totals": totals,
            "tables": tables_summary,
        },
    )
