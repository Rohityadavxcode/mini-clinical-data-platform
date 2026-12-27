from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

import duckdb

from clinical_platform.pipeline.mappings import EXPECTED_COLUMNS


class IngestionError(ValueError):
    """Raised when an input folder or CSV file fails mandatory ingestion checks."""


@dataclass(frozen=True)
class IngestedTable:
    name: str
    source_path: Path
    bronze_path: Path
    row_count: int
    columns: tuple[str, ...]


def _read_header(csv_path: Path) -> list[str]:
    if csv_path.stat().st_size == 0:
        raise IngestionError(f"Input file is empty: {csv_path.name}")
    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.reader(fh)
        header = next(reader, None)
    if not header:
        raise IngestionError(f"Input file has no header row: {csv_path.name}")
    return [col.strip() for col in header]


def _validate_header(table_name: str, csv_path: Path, actual: list[str]) -> None:
    expected = EXPECTED_COLUMNS[table_name]
    actual_set = set(actual)
    missing = [col for col in expected if col not in actual_set]
    if missing:
        raise IngestionError(
            f"{csv_path.name} is missing required column(s): {', '.join(missing)}"
        )


def _quote_sql_str(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _quote_ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def ingest_csv_folder(
    input_dir: Path,
    bronze_dir: Path,
    conn: duckdb.DuckDBPyConnection,
) -> dict[str, IngestedTable]:
    """Validate and load all four source CSVs into Bronze Parquet tables.

    All source columns are stored verbatim as VARCHAR so normalization decides
    how to parse dates, numbers, blanks, and malformed records without silent loss.
    """
    if not input_dir.exists() or not input_dir.is_dir():
        raise IngestionError(f"Input directory does not exist or is not a directory: {input_dir}")

    bronze_dir.mkdir(parents=True, exist_ok=True)
    ingested: dict[str, IngestedTable] = {}

    for table_name, expected_cols in EXPECTED_COLUMNS.items():
        csv_path = input_dir / f"{table_name}.csv"
        if not csv_path.exists():
            raise IngestionError(f"Missing required input file: {csv_path.name} in {input_dir}")

        header = _read_header(csv_path)
        _validate_header(table_name, csv_path, header)

        bronze_path = bronze_dir / f"{table_name}.parquet"
        select_cols = ", ".join(_quote_ident(col) for col in expected_cols)
        sql_source = _quote_sql_str(str(csv_path))
        sql_target = _quote_sql_str(str(bronze_path))

        # Preserve every cell as text, and attach filename + 1-indexed CSV line number
        # (data rows start at line 2 after header).
        conn.execute(
            f"""
            COPY (
                SELECT
                    {select_cols},
                    {_quote_sql_str(csv_path.name)} AS _source_file,
                    CAST(row_number() OVER () + 1 AS BIGINT) AS _source_row
                FROM read_csv(
                    {sql_source},
                    header = true,
                    all_varchar = true,
                    strict_mode = false,
                    nullstr = '',
                    auto_detect = false,
                    columns = {{{", ".join(f"{_quote_sql_str(c)}: 'VARCHAR'" for c in header)}}},
                    ignore_errors = false
                )
            ) TO {sql_target} (FORMAT PARQUET, COMPRESSION ZSTD)
            """
        )

        row_count = conn.execute(
            f"SELECT COUNT(*) FROM read_parquet({sql_target})"
        ).fetchone()[0]
        if row_count == 0:
            raise IngestionError(f"Input file contains header only and zero data rows: {csv_path.name}")

        ingested[table_name] = IngestedTable(
            name=table_name,
            source_path=csv_path,
            bronze_path=bronze_path,
            row_count=int(row_count),
            columns=expected_cols,
        )

    return ingested
