from __future__ import annotations

import os
from pathlib import Path

import duckdb
import pyarrow as pa

from clinical_platform.pipeline.privacy import patient_date_shift_days, pseudonymize_id


def _qstr(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _build_id_map(
    conn: duckdb.DuckDBPyConnection,
    table_name: str,
    raw_ids: list[str],
    secret: str,
    prefix: str,
) -> None:
    conn.execute(f"DROP TABLE IF EXISTS {table_name}")
    pseudo_ids = [pseudonymize_id(rid, secret, prefix) for rid in raw_ids]
    tbl = pa.table(
        {
            "raw_id": pa.array(raw_ids, type=pa.string()),
            "pseudo_id": pa.array(pseudo_ids, type=pa.string()),
        }
    )
    conn.register(f"{table_name}_src", tbl)
    conn.execute(f"CREATE TEMP TABLE {table_name} AS SELECT raw_id, pseudo_id FROM {table_name}_src")
    conn.unregister(f"{table_name}_src")


def build_gold_layer(
    silver_paths: dict[str, Path],
    gold_dir: Path,
    db_path: Path,
    secret: str,
    conn: duckdb.DuckDBPyConnection,
    enable_date_shift: bool = False,
    date_shift_max_days: int = 180,
) -> dict[str, int]:
    """Pseudonymize identifiers, optionally shift dates per patient, and build Gold DuckDB.

    Only non-identifying columns and HMAC-SHA256 pseudonymous IDs reach Gold.
    The analytical DuckDB file is written to a temp path and swapped atomically.
    """
    gold_dir.mkdir(parents=True, exist_ok=True)
    db_path.parent.mkdir(parents=True, exist_ok=True)

    # 1. Patient pseudonym + deterministic shift map (all patients come from Silver patients).
    raw_patients = [
        r[0]
        for r in conn.execute(
            f"SELECT raw_patient_id FROM read_parquet({_qstr(str(silver_paths['patients']))})"
        ).fetchall()
    ]
    conn.execute("DROP TABLE IF EXISTS _patient_map")
    patient_pids = [pseudonymize_id(rid, secret, "pid") for rid in raw_patients]
    shift_days_list = [
        patient_date_shift_days(rid, secret, date_shift_max_days) if enable_date_shift else 0
        for rid in raw_patients
    ]
    pmap_tbl = pa.table(
        {
            "raw_id": pa.array(raw_patients, type=pa.string()),
            "patient_pid": pa.array(patient_pids, type=pa.string()),
            "shift_days": pa.array(shift_days_list, type=pa.int32()),
        }
    )
    conn.register("_patient_map_src", pmap_tbl)
    conn.execute(
        "CREATE TEMP TABLE _patient_map AS SELECT raw_id, patient_pid, shift_days FROM _patient_map_src"
    )
    conn.unregister("_patient_map_src")

    # 2. Pseudonymize encounter and payer UUIDs too so no raw source IDs leak into Gold.
    enc_union = f"""
        SELECT DISTINCT raw_encounter_id AS id FROM read_parquet({_qstr(str(silver_paths['conditions']))}) WHERE raw_encounter_id IS NOT NULL
        UNION
        SELECT DISTINCT raw_encounter_id AS id FROM read_parquet({_qstr(str(silver_paths['medications']))}) WHERE raw_encounter_id IS NOT NULL
        UNION
        SELECT DISTINCT raw_encounter_id AS id FROM read_parquet({_qstr(str(silver_paths['observations']))}) WHERE raw_encounter_id IS NOT NULL
    """
    raw_encounters = [r[0] for r in conn.execute(enc_union).fetchall()]
    _build_id_map(conn, "_encounter_map", raw_encounters, secret, "enc")

    raw_payers = [
        r[0]
        for r in conn.execute(
            f"SELECT DISTINCT raw_payer_id FROM read_parquet({_qstr(str(silver_paths['medications']))}) WHERE raw_payer_id IS NOT NULL"
        ).fetchall()
    ]
    _build_id_map(conn, "_payer_map", raw_payers, secret, "pay")

    # 3. Write Gold Parquet files with all direct PII removed.
    gold_patients = gold_dir / "patients.parquet"
    gold_conditions = gold_dir / "conditions.parquet"
    gold_medications = gold_dir / "medications.parquet"
    gold_observations = gold_dir / "observations.parquet"

    conn.execute(
        f"""
        COPY (
            SELECT
                pm.patient_pid,
                CAST(p.birth_date + CAST(pm.shift_days AS INTEGER) AS DATE) AS birth_date,
                CASE WHEN p.death_date IS NOT NULL
                     THEN CAST(p.death_date + CAST(pm.shift_days AS INTEGER) AS DATE)
                     ELSE NULL END AS death_date,
                p.marital,
                p.race,
                p.ethnicity,
                p.gender,
                p.state
            FROM read_parquet({_qstr(str(silver_paths['patients']))}) p
            INNER JOIN _patient_map pm ON p.raw_patient_id = pm.raw_id
        ) TO {_qstr(str(gold_patients))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                pm.patient_pid,
                em.pseudo_id AS encounter_pid,
                CAST(c.start_date + CAST(pm.shift_days AS INTEGER) AS DATE) AS start_date,
                CASE WHEN c.stop_date IS NOT NULL
                     THEN CAST(c.stop_date + CAST(pm.shift_days AS INTEGER) AS DATE)
                     ELSE NULL END AS stop_date,
                c.code,
                c.description
            FROM read_parquet({_qstr(str(silver_paths['conditions']))}) c
            INNER JOIN _patient_map pm ON c.raw_patient_id = pm.raw_id
            LEFT JOIN _encounter_map em ON c.raw_encounter_id = em.raw_id
        ) TO {_qstr(str(gold_conditions))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                pm.patient_pid,
                pay.pseudo_id AS payer_pid,
                em.pseudo_id AS encounter_pid,
                CAST(m.start_date + CAST(pm.shift_days AS INTEGER) AS DATE) AS start_date,
                CASE WHEN m.stop_date IS NOT NULL
                     THEN CAST(m.stop_date + CAST(pm.shift_days AS INTEGER) AS DATE)
                     ELSE NULL END AS stop_date,
                m.rxnorm_code,
                m.raw_description,
                m.generic_name,
                m.drug_map_status,
                m.dispenses,
                m.total_cost,
                m.reason_code,
                m.reason_description
            FROM read_parquet({_qstr(str(silver_paths['medications']))}) m
            INNER JOIN _patient_map pm ON m.raw_patient_id = pm.raw_id
            LEFT JOIN _encounter_map em ON m.raw_encounter_id = em.raw_id
            LEFT JOIN _payer_map pay ON m.raw_payer_id = pay.raw_id
        ) TO {_qstr(str(gold_medications))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    conn.execute(
        f"""
        COPY (
            SELECT
                pm.patient_pid,
                em.pseudo_id AS encounter_pid,
                CAST(o.obs_date + CAST(pm.shift_days AS INTEGER) AS DATE) AS obs_date,
                o.loinc_code,
                o.description,
                o.value_raw,
                o.value_num,
                o.unit,
                o.value_type
            FROM read_parquet({_qstr(str(silver_paths['observations']))}) o
            INNER JOIN _patient_map pm ON o.raw_patient_id = pm.raw_id
            LEFT JOIN _encounter_map em ON o.raw_encounter_id = em.raw_id
        ) TO {_qstr(str(gold_observations))} (FORMAT PARQUET, COMPRESSION ZSTD)
        """
    )

    # 4. Materialize Gold analytical DuckDB atomically (no raw PII tables inside DuckDB).
    tmp_db = db_path.with_suffix(".duckdb.tmp")
    if tmp_db.exists():
        tmp_db.unlink()
    gold_conn = duckdb.connect(str(tmp_db))
    counts: dict[str, int] = {}
    try:
        for table_name, parquet_path in (
            ("patients", gold_patients),
            ("conditions", gold_conditions),
            ("medications", gold_medications),
            ("observations", gold_observations),
        ):
            gold_conn.execute(
                f"CREATE TABLE {table_name} AS SELECT * FROM read_parquet({_qstr(str(parquet_path))})"
            )
            counts[table_name] = int(
                gold_conn.execute(f"SELECT COUNT(*) FROM {table_name}").fetchone()[0]
            )
        gold_conn.execute(
            "CREATE TABLE metadata (key VARCHAR PRIMARY KEY, value VARCHAR)"
        )
        gold_conn.execute(
            "INSERT INTO metadata VALUES ('date_shift_enabled', ?)",
            [str(enable_date_shift).lower()],
        )
        gold_conn.execute(
            "INSERT INTO metadata VALUES ('date_shift_max_days', ?)",
            [str(date_shift_max_days if enable_date_shift else 0)],
        )
    finally:
        gold_conn.close()

    os.replace(tmp_db, db_path)
    return counts
