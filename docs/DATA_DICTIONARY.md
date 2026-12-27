# Data Dictionary & Normalization Rules

All headers and statistics below were verified directly against `coherent-clinical-data-csv` (MITRE Coherent Data Set, CC BY 4.0).

## Verified Source Files

### 1. `patients.csv` (3,539 rows, 25 columns)
`Id`, `BIRTHDATE`, `DEATHDATE`, `SSN`, `DRIVERS`, `PASSPORT`, `PREFIX`, `FIRST`, `LAST`, `SUFFIX`, `MAIDEN`, `MARITAL`, `RACE`, `ETHNICITY`, `GENDER`, `BIRTHPLACE`, `ADDRESS`, `CITY`, `STATE`, `COUNTY`, `ZIP`, `LAT`, `LON`, `HEALTHCARE_EXPENSES`, `HEALTHCARE_COVERAGE`

- Observed date format: `YYYY-MM-DD` (100% of non-blank `BIRTHDATE` and `DEATHDATE`).
- Observed blanks: `DEATHDATE` (2,000), `SUFFIX` (3,477), `MAIDEN` (2,424), `ZIP` (1,660), `DRIVERS` (55), `PASSPORT` (104), `PREFIX` (60), `MARITAL` (292).
- Gold columns retained: `patient_pid`, `birth_date`, `death_date`, `marital`, `race`, `ethnicity`, `gender`, `state`. All 16 direct/location identifier columns are dropped.

### 2. `conditions.csv` (35,874 rows, 6 columns)
`START`, `STOP`, `PATIENT`, `ENCOUNTER`, `CODE`, `DESCRIPTION`

- Observed date format: `YYYY-MM-DD` (100%).
- Observed blanks: `STOP` (22,007 ongoing conditions).
- Diabetes rule: exact match `CODE = '44054006'` AND `DESCRIPTION = 'Diabetes'` (382 rows). Other diabetes-related rows (e.g., `Prediabetes` `15777000`: 1,516 rows; diabetic complications) are preserved in Silver/Gold but excluded from the primary cohort definition per hackathon rules.

### 3. `medications.csv` (371,210 rows, 13 columns)
`START`, `STOP`, `PATIENT`, `PAYER`, `ENCOUNTER`, `CODE`, `DESCRIPTION`, `BASE_COST`, `PAYER_COVERAGE`, `DISPENSES`, `TOTALCOST`, `REASONCODE`, `REASONDESCRIPTION`

- Observed timestamp format: ISO-8601 UTC `YYYY-MM-DDTHH:MM:SSZ` (normalized to literal calendar date `YYYY-MM-DD`).
- Observed blanks: `STOP` (11,819 ongoing prescriptions), `REASONCODE` (83,270), `REASONDESCRIPTION` (83,270).
- Observed anomalies: **70 rows where `STOP < START`** (none are metformin). Rejected with reason `stop_before_start`.
- Metformin in source: RxNorm `860975` (`24 HR Metformin hydrochloride 500 MG Extended Release Oral Tablet`, 28,065 rows) → normalized to `generic_name = 'metformin'`.
- Drug normalization policy: explicit `RXNORM_GENERIC_MAP` for the verified top medications plus an explicit `metformin` ingredient fallback for alternate compatible datasets. Unmapped RxNorm codes stay `NULL` (`drug_map_status = 'unmapped'`) rather than guessing.

### 4. `observations.csv` (1,480,409 rows, 8 columns)
`DATE`, `PATIENT`, `ENCOUNTER`, `CODE`, `DESCRIPTION`, `VALUE`, `UNITS`, `TYPE`

- Observed timestamp format: ISO-8601 UTC `YYYY-MM-DDTHH:MM:SSZ` (normalized to literal calendar date `YYYY-MM-DD`).
- Observed blanks: `UNITS` (51,831 text observations), `ENCOUNTER` (69,531).
- Observed exact duplicates: **1,249 rows** (including 1 duplicate HbA1c `4548-4` row). First occurrence by `_source_row` is kept; duplicates are rejected with reason `duplicate_row`.
- HbA1c (`4548-4`): 31,234 raw rows, 100% unit `%`, 100% numeric, range `2.3` to `9.6`, 168 rows equal to `5.7`, 14,212 rows `> 5.7`.
- HbA1c unit rule: only `%` is accepted for LOINC `4548-4`. Rows with any other unit (e.g., `mmol/mol`, `mg/dL`, blank) are rejected as `unsupported_hba1c_unit` instead of silently guessing conversions.

## Rejection Priority (Exact Accounting Identity)

For every table, `input_rows == accepted_rows + rejected_rows`. Rejection checks run in deterministic order so each rejected CSV line is logged exactly once:

1. `duplicate_row` / `duplicate_patient_id`
2. Missing required identifier (`missing_patient_id`)
3. Referential integrity (`unknown_patient` for child tables)
4. Missing/invalid/inverted calendar dates (`missing_*_date`, `invalid_*_date`, `birth_after_death`, `stop_before_start`)
5. Missing required clinical fields (`missing_code`, `missing_value`)
6. HbA1c value/unit checks (`unsupported_hba1c_unit`, `non_numeric_hba1c`, `implausible_hba1c_value`)
