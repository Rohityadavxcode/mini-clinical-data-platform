export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toLocaleString("en-US");
}

export function formatPercent(numerator: number, denominator: number, digits = 2): string {
  if (!denominator) return "0.00%";
  return `${((numerator / denominator) * 100).toFixed(digits)}%`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatDurationSeconds(startIso?: string | null, endIso?: string | null): string {
  if (!startIso || !endIso) return "—";
  const diffMs = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return "—";
  return `${(diffMs / 1000).toFixed(1)}s`;
}

export function humanizeReason(reason: string): string {
  return reason
    .split("_")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ");
}

export function reasonSeverity(reason: string): "high" | "medium" | "low" {
  if (
    reason.includes("unknown_patient") ||
    reason.includes("unsupported") ||
    reason.includes("missing_patient_id") ||
    reason.includes("invalid_")
  ) {
    return "high";
  }
  if (reason.includes("stop_before_start") || reason.includes("birth_after_death") || reason.includes("non_numeric")) {
    return "medium";
  }
  return "low";
}

export function reasonExplanation(reason: string): string {
  switch (reason) {
    case "duplicate_row":
      return "Exact duplicate row across all source columns. The earliest source row is kept.";
    case "duplicate_patient_id":
      return "Repeated patient primary key in patients.csv. First valid record is retained.";
    case "unknown_patient":
      return "Foreign-key violation: PATIENT ID does not match any accepted row in patients.csv.";
    case "stop_before_start":
      return "Logical date inversion where STOP precedes START calendar date.";
    case "birth_after_death":
      return "Logical date inversion where BIRTHDATE is after DEATHDATE.";
    case "unsupported_hba1c_unit":
      return "HbA1c (LOINC 4548-4) unit is not '%'. Rejected instead of guessing conversions.";
    case "non_numeric_hba1c":
      return "HbA1c value cannot be parsed as a finite number.";
    case "implausible_hba1c_value":
      return "HbA1c value falls outside the physiological validation band (0–30%).";
    case "invalid_date":
    case "invalid_birth_date":
    case "invalid_death_date":
    case "invalid_start_date":
    case "invalid_stop_date":
      return "Calendar date is malformed or impossible (e.g., Feb 30 or month 13).";
    case "missing_birth_date":
      return "Required patient BIRTHDATE is blank, so adult age cannot be evaluated.";
    default:
      return "Record failed schema or clinical validation rules and was quarantined.";
  }
}
