import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  CalendarX2,
  CopyCheck,
  Download,
  RefreshCw,
  Ruler,
  ShieldCheck,
  UserX,
} from "lucide-react";
import { fetchQualitySummary } from "../services/quality";
import { useAsyncData } from "../hooks/useAsyncData";
import { useToast } from "../hooks/useToast";
import {
  formatNumber,
  formatPercent,
  humanizeReason,
  reasonExplanation,
  reasonSeverity,
} from "../utils/format";
import { DataTable, type ColumnDef } from "../components/common/DataTable";
import {
  Button,
  ChartCard,
  EmptyState,
  ErrorState,
  FilterDropdown,
  LoadingSkeleton,
  SearchBar,
  StatCard,
  StatusBadge,
} from "../components/common/ui";

interface RejectionRow {
  sourceFile: string;
  table: string;
  reason: string;
  category: string;
  severity: "high" | "medium" | "low";
  count: number;
  explanation: string;
}

function classifyCategory(reason: string): string {
  if (reason.includes("duplicate")) return "Duplicates";
  if (reason.includes("unknown_patient")) return "Referential Integrity";
  if (reason.includes("unit") || reason.includes("hba1c")) return "Lab Units & Values";
  if (reason.includes("date") || reason.includes("start") || reason.includes("birth")) return "Dates";
  if (reason.includes("code")) return "Clinical Codes";
  return "Missing Fields";
}

export default function DataQuality() {
  const { notify } = useToast();
  const qualityRes = useAsyncData((s) => fetchQualitySummary(s), []);
  const [fileFilter, setFileFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [search, setSearch] = useState("");

  const report = qualityRes.data?.latest;

  const rejectionRows = useMemo<RejectionRow[]>(() => {
    if (!report) return [];
    const list: RejectionRow[] = [];
    for (const [table, data] of Object.entries(report.tables)) {
      for (const [reason, count] of Object.entries(data.rejections_by_reason)) {
        list.push({
          sourceFile: `${table}.csv`,
          table,
          reason,
          category: classifyCategory(reason),
          severity: reasonSeverity(reason),
          count,
          explanation: reasonExplanation(reason),
        });
      }
    }
    return list.sort((a, b) => b.count - a.count);
  }, [report]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rejectionRows.filter((row) => {
      if (fileFilter !== "all" && row.sourceFile !== fileFilter) return false;
      if (categoryFilter !== "all" && row.category !== categoryFilter) return false;
      if (severityFilter !== "all" && row.severity !== severityFilter) return false;
      if (
        q &&
        !row.reason.toLowerCase().includes(q) &&
        !row.sourceFile.toLowerCase().includes(q) &&
        !row.explanation.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [rejectionRows, fileFilter, categoryFilter, severityFilter, search]);

  const sourceComparisonData = useMemo(() => {
    if (!report) return [];
    return ["patients", "conditions", "medications", "observations"].map((t) => {
      const td = report.tables[t];
      return {
        file: `${t}.csv`,
        accepted: td?.accepted_rows ?? 0,
        rejected: td?.rejected_rows ?? 0,
        blanks: Object.values(td?.null_counts ?? {}).reduce((a, b) => a + b, 0),
      };
    });
  }, [report]);

  const nullRows = useMemo(() => {
    if (!report) return [];
    const out: Array<{ file: string; column: string; blanks: number; pct: string }> = [];
    for (const [table, data] of Object.entries(report.tables)) {
      for (const [column, blanks] of Object.entries(data.null_counts)) {
        out.push({
          file: `${table}.csv`,
          column,
          blanks,
          pct: formatPercent(blanks, data.input_rows, 1),
        });
      }
    }
    return out.sort((a, b) => b.blanks - a.blanks);
  }, [report]);

  const columns: ColumnDef<RejectionRow>[] = [
    { key: "file", header: "Source File", render: (r) => <span className="mono">{r.sourceFile}</span> },
    { key: "reason", header: "Reason", render: (r) => <strong>{humanizeReason(r.reason)}</strong> },
    { key: "category", header: "Category", render: (r) => r.category },
    {
      key: "severity",
      header: "Severity",
      render: (r) => (
        <StatusBadge
          tone={r.severity === "high" ? "error" : r.severity === "medium" ? "warning" : "neutral"}
        >
          {r.severity}
        </StatusBadge>
      ),
    },
    {
      key: "count",
      header: "Rejected Rows",
      align: "right",
      render: (r) => <span className="tabular">{formatNumber(r.count)}</span>,
    },
    {
      key: "explanation",
      header: "Rule Explanation",
      render: (r) => <span style={{ color: "var(--color-text-secondary)", fontSize: 12.5 }}>{r.explanation}</span>,
    },
  ];

  if (qualityRes.loading && !report) {
    return <LoadingSkeleton cards={4} />;
  }

  if (qualityRes.error) {
    return (
      <div className="stack-lg">
        <div className="page-header">
          <div>
            <h1 className="page-title">Data Quality Intelligence</h1>
            <p className="page-subtitle">Inspect validation checks, anomalies, and normalization coverage.</p>
          </div>
        </div>
        <ErrorState message={qualityRes.error} onRetry={qualityRes.refetch} />
      </div>
    );
  }

  if (!report) {
    return (
      <EmptyState
        title="No quality report yet"
        description="Run the ETL pipeline to generate data-quality findings and rejection audit metrics."
      />
    );
  }

  const totals = report.totals;
  const medNorm = report.tables.medications?.drug_normalization ?? {};
  const obsStats = report.tables.observations;

  const exportRejectionsCsv = () => {
    const header = "source_file,reason,category,severity,rejected_rows,explanation";
    const lines = filteredRows.map(
      (r) =>
        `"${r.sourceFile}","${r.reason}","${r.category}","${r.severity}",${r.count},"${r.explanation.replace(/"/g, '""')}"`
    );
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cliniq-quality-summary-${report.run_id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify("success", "Exported CSV summary", `${filteredRows.length} non-PII rejection group(s)`);
  };

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Data Quality Intelligence</h1>
          <p className="page-subtitle">
            Non-sensitive validation telemetry for run <span className="mono">{report.run_id}</span>. Zero patient identifiers displayed.
          </p>
        </div>
        <div className="page-meta">
          <Button variant="secondary" onClick={exportRejectionsCsv} disabled={filteredRows.length === 0}>
            <Download size={14} aria-hidden="true" />
            Export Summary CSV
          </Button>
          <Button variant="secondary" onClick={qualityRes.refetch}>
            <RefreshCw size={14} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      <div className="grid-4">
        <StatCard
          label="Duplicate Records"
          value={formatNumber(totals.duplicate_rows)}
          hint="First source row kept"
          icon={<CopyCheck size={16} />}
        />
        <StatCard
          label="Date Issues"
          value={formatNumber(totals.invalid_dates + totals.inverted_dates)}
          hint={`${totals.invalid_dates} invalid · ${totals.inverted_dates} inverted`}
          icon={<CalendarX2 size={16} />}
        />
        <StatCard
          label="Unknown Patients"
          value={formatNumber(totals.unknown_patients)}
          hint="Orphan foreign-key rows"
          icon={<UserX size={16} />}
        />
        <StatCard
          label="Unsupported Units"
          value={formatNumber(totals.unsupported_units)}
          hint="Strict % enforcement on HbA1c"
          icon={<Ruler size={16} />}
        />
      </div>

      <div className="grid-2">
        <ChartCard
          title="Source-File Blank Cell Counts"
          description="Empty optional/source cells detected in Bronze before normalization."
        >
          <div style={{ width: "100%", height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={sourceComparisonData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="file" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                  tick={{ fontSize: 12, fill: "#64748b" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip formatter={(v: number) => formatNumber(v)} />
                <Bar dataKey="blanks" name="Blank Cells" fill="#2563eb" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard
          title="Medication Normalization & HbA1c Summary"
          description="Explicit RxNorm mapping coverage and accepted HbA1c distribution."
        >
          <div className="stack-md">
            <div className="grid-2">
              <div style={{ padding: 12, background: "var(--color-bg)", borderRadius: 8, border: "1px solid var(--color-border)" }}>
                <div className="stat-label">RxNorm Mapped</div>
                <div style={{ fontSize: 20, fontWeight: 700 }} className="tabular">
                  {formatNumber(medNorm.rxnorm_map ?? 0)}
                </div>
                <div className="stat-hint">Explicit verified generic map</div>
              </div>
              <div style={{ padding: 12, background: "var(--color-bg)", borderRadius: 8, border: "1px solid var(--color-border)" }}>
                <div className="stat-label">Left Unmapped</div>
                <div style={{ fontSize: 20, fontWeight: 700 }} className="tabular">
                  {formatNumber(medNorm.unmapped ?? 0)}
                </div>
                <div className="stat-hint">No guessed drug names</div>
              </div>
            </div>
            <div className="grid-3">
              <div>
                <div className="stat-label">HbA1c Rows (4548-4)</div>
                <div style={{ fontWeight: 600 }} className="tabular">
                  {formatNumber(obsStats?.hba1c_accepted_rows)}
                </div>
              </div>
              <div>
                <div className="stat-label">Accepted Unit</div>
                <div style={{ fontWeight: 600 }}>{obsStats?.hba1c_unit ?? "%"}</div>
              </div>
              <div>
                <div className="stat-label">Observed Range</div>
                <div style={{ fontWeight: 600 }} className="tabular">
                  {obsStats?.hba1c_min ?? "—"} – {obsStats?.hba1c_max ?? "—"}%
                </div>
              </div>
            </div>
            <div
              className="callout"
              style={{
                display: "flex",
                gap: 8,
                alignItems: "flex-start",
                background: "var(--color-success-soft)",
                borderColor: "var(--color-success-border)",
                color: "#166534",
              }}
            >
              <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2, color: "var(--color-success)" }} aria-hidden="true" />
              <span>
                <strong>Privacy Protected:</strong> Only aggregate rejection counts are exposed via the API.
                Individual rejected row payloads stay strictly inside local protected staging storage.
              </span>
            </div>
          </div>
        </ChartCard>
      </div>

      {/* Filterable Rejection Reasons */}
      <section className="stack-md">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <h2 className="section-title" style={{ margin: 0 }}>Rejection Reasons Ledger</h2>
          <div className="chip-row" aria-label="Quick category filters">
            {[
              { value: "all", label: "All" },
              { value: "Duplicates", label: "Duplicates" },
              { value: "Dates", label: "Dates" },
              { value: "Lab Units & Values", label: "Lab Units" },
            ].map((chip) => (
              <button
                key={chip.value}
                type="button"
                className={`chip ${categoryFilter === chip.value ? "active" : ""}`}
                onClick={() => setCategoryFilter(chip.value)}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
        <div className="toolbar">
            <SearchBar
              value={search}
              onChange={setSearch}
              placeholder="Search reason or rule..."
              label="Filter rejection reasons"
            />
            <FilterDropdown
              label="File"
              value={fileFilter}
              onChange={setFileFilter}
              options={[
                { value: "all", label: "All files" },
                { value: "patients.csv", label: "patients.csv" },
                { value: "conditions.csv", label: "conditions.csv" },
                { value: "medications.csv", label: "medications.csv" },
                { value: "observations.csv", label: "observations.csv" },
              ]}
            />
            <FilterDropdown
              label="Category"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: "all", label: "All categories" },
                { value: "Duplicates", label: "Duplicates" },
                { value: "Dates", label: "Dates" },
                { value: "Referential Integrity", label: "Referential Integrity" },
                { value: "Lab Units & Values", label: "Lab Units & Values" },
                { value: "Clinical Codes", label: "Clinical Codes" },
                { value: "Missing Fields", label: "Missing Fields" },
              ]}
            />
            <FilterDropdown
              label="Severity"
              value={severityFilter}
              onChange={setSeverityFilter}
              options={[
                { value: "all", label: "All severities" },
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "Low" },
              ]}
            />
        </div>
        <DataTable
          columns={columns}
          rows={filteredRows}
          rowKey={(r) => `${r.sourceFile}-${r.reason}`}
          pageSize={8}
          emptyTitle="No matching rejection reasons"
          emptyDescription="No rejection rules match your active filters."
        />
      </section>

      {/* Missing Values Breakdown */}
      <section className="stack-md">
        <h2 className="section-title" style={{ margin: 0 }}>Source Missing-Value Audit (Bronze)</h2>
        <ChartCard title="Null / Blank Columns" description="Observed blank counts before normalization (living patients without DEATHDATE and active prescriptions without STOP are expected).">
          <div style={{ width: "100%", height: 220 }}>
            <ResponsiveContainer>
              <BarChart data={nullRows.slice(0, 8)} margin={{ top: 8, right: 16, left: 4, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="column" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                  tick={{ fontSize: 12, fill: "#64748b" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip formatter={(v: number) => formatNumber(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="blanks" name="Blank Cells" fill="#64748b" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        <DataTable
          columns={[
            { key: "file", header: "Source File", render: (r) => <span className="mono">{r.file}</span> },
            { key: "col", header: "Column", render: (r) => <span className="mono">{r.column}</span> },
            { key: "blanks", header: "Blank Count", align: "right", render: (r) => <span className="tabular">{formatNumber(r.blanks)}</span> },
            { key: "pct", header: "Share of File", align: "right", render: (r) => <span className="tabular">{r.pct}</span> },
          ]}
          rows={nullRows}
          rowKey={(r) => `${r.file}-${r.column}`}
          pageSize={8}
        />
      </section>
    </div>
  );
}
