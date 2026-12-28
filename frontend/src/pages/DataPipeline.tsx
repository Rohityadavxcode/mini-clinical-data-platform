import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  CircleDot,
  Clock,
  Play,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { fetchAdminOverview, triggerQuickPipelineRun } from "../services/assistant";
import { fetchPipelineStatus, triggerPipelineRun } from "../services/pipeline";
import { fetchQualitySummary } from "../services/quality";
import { useAsyncData } from "../hooks/useAsyncData";
import { useToast } from "../hooks/useToast";
import type { PipelineRunHistoryItem } from "../types/api";
import {
  formatDurationSeconds,
  formatNumber,
  formatTimestamp,
} from "../utils/format";
import { DataTable, type ColumnDef } from "../components/common/DataTable";
import { ExampleWalkthrough } from "../components/pipeline/ExampleWalkthrough";
import {
  Button,
  ConfirmationDialog,
  ErrorState,
  LoadingSkeleton,
  StatusBadge,
  type BadgeTone,
} from "../components/common/ui";

interface StageInfo {
  id: string;
  title: string;
  description: string;
  status: "succeeded" | "running" | "failed" | "pending";
  processed: number | null;
  rejected: number | null;
  startedAt?: string;
  completedAt?: string | null;
  error?: string | null;
}

const STAGE_ORDER = [
  "source_files",
  "ingestion",
  "bronze",
  "silver",
  "pseudonymization",
  "gold",
  "research_ready",
];

function mapStageProgress(activeStage: string | undefined, overallStatus: string | undefined): number {
  if (overallStatus === "succeeded") return STAGE_ORDER.length;
  if (!activeStage || activeStage === "not_run") return 0;
  switch (activeStage) {
    case "ingestion":
      return 1;
    case "normalization":
      return 3;
    case "privacy_gold":
      return 4;
    case "verification":
      return 6;
    case "complete":
      return STAGE_ORDER.length;
    default:
      return 0;
  }
}

export default function DataPipeline() {
  const { notify } = useToast();
  const statusRes = useAsyncData((s) => fetchPipelineStatus(s), []);
  const qualityRes = useAsyncData((s) => fetchQualitySummary(s), []);
  const adminRes = useAsyncData((s) => fetchAdminOverview(s), []);
  const [selectedStageId, setSelectedStageId] = useState("source_files");
  const [inputDir, setInputDir] = useState("");
  const [enableDateShift, setEnableDateShift] = useState(false);
  const [maxShiftDays, setMaxShiftDays] = useState(180);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [quickSubmitting, setQuickSubmitting] = useState(false);

  const isRunning = statusRes.data?.active || statusRes.data?.latest.status === "running";
  const defaultDatasetName = adminRes.data?.default_dataset_name ?? null;
  const canQuickRun = Boolean(adminRes.data?.default_dataset_available) && !isRunning;
  const location = useLocation();

  useEffect(() => {
    if (location.hash === "#bad-input-tests" && !statusRes.loading) {
      window.setTimeout(() => {
        document.getElementById("bad-input-tests")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    }
  }, [location.hash, statusRes.loading]);

  // Poll only while a real pipeline job is running on the backend.
  useEffect(() => {
    if (!isRunning) return;
    const id = window.setInterval(() => {
      statusRes.refetch();
      qualityRes.refetch();
    }, 2500);
    return () => window.clearInterval(id);
  }, [isRunning, statusRes, qualityRes]);

  const stages = useMemo<StageInfo[]>(() => {
    const latest = statusRes.data?.latest;
    const report = qualityRes.data?.latest;
    const totals = report?.totals;
    const goldTotal = statusRes.data?.gold_database.tables
      ? Object.values(statusRes.data.gold_database.tables).reduce((a, b) => a + b, 0)
      : null;

    const doneIdx = mapStageProgress(latest?.stage, latest?.status);
    const resolveStatus = (idx: number): StageInfo["status"] => {
      if (latest?.status === "succeeded") return "succeeded";
      if (latest?.status === "running") {
        if (idx < doneIdx) return "succeeded";
        if (idx === doneIdx) return "running";
        return "pending";
      }
      if (latest?.status === "failed") {
        if (idx < doneIdx) return "succeeded";
        if (idx === doneIdx) return "failed";
        return "pending";
      }
      return "pending";
    };

    const defs: Array<Omit<StageInfo, "status" | "startedAt" | "completedAt" | "error">> = [
      {
        id: "source_files",
        title: "Source Files",
        description: "patients.csv, conditions.csv, medications.csv, and observations.csv located in the configured folder.",
        processed: totals?.input_rows ?? null,
        rejected: null,
      },
      {
        id: "ingestion",
        title: "Ingestion",
        description: "Validates presence, non-empty size, and required headers before streaming CSVs as verbatim text.",
        processed: totals?.input_rows ?? null,
        rejected: null,
      },
      {
        id: "bronze",
        title: "Bronze",
        description: "Immutable Parquet staging with _source_file and _source_row lineage columns.",
        processed: totals?.input_rows ?? null,
        rejected: null,
      },
      {
        id: "silver",
        title: "Silver",
        description: "Deduplication, calendar-date validation, foreign-key integrity, drug & HbA1c unit checks, and rejection ledger.",
        processed: totals?.accepted_rows ?? null,
        rejected: totals?.rejected_rows ?? null,
      },
      {
        id: "pseudonymization",
        title: "Pseudonymization",
        description: "Keyed HMAC-SHA256 replacement for patient, encounter, and payer IDs; direct PII removed; optional date shift.",
        processed: totals?.accepted_rows ?? null,
        rejected: null,
      },
      {
        id: "gold",
        title: "Gold",
        description: "Research-ready Parquet tables atomically swapped into clinical_platform.duckdb.",
        processed: goldTotal,
        rejected: null,
      },
      {
        id: "research_ready",
        title: "Research Ready",
        description: "Deterministic metformin-HbA1c verification query executed with server-side <10 suppression.",
        processed: report?.primary_query.count ?? null,
        rejected: null,
      },
    ];

    return defs.map((def, idx) => ({
      ...def,
      status: resolveStatus(idx),
      startedAt: latest?.started_at,
      completedAt: latest?.completed_at,
      error: latest?.status === "failed" ? latest.error : null,
    }));
  }, [statusRes.data, qualityRes.data]);

  const selectedStage = stages.find((s) => s.id === selectedStageId) ?? stages[0];

  const handleTriggerRun = async () => {
    setConfirmOpen(false);
    setSubmitting(true);
    try {
      const res = await triggerPipelineRun({
        input_dir: inputDir.trim(),
        enable_date_shift: enableDateShift,
        date_shift_max_days: maxShiftDays,
      });
      notify("success", "Pipeline run scheduled", res.data.message);
      statusRes.refetch();
    } catch (err) {
      notify("error", "Unable to start pipeline", err instanceof Error ? err.message : "Unknown error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickRun = async () => {
    setQuickSubmitting(true);
    try {
      const res = await triggerQuickPipelineRun(enableDateShift);
      notify("success", "Quick pipeline run started", res.data.message);
      statusRes.refetch();
    } catch (err) {
      notify("error", "Unable to start quick run", err instanceof Error ? err.message : "Unknown error");
    } finally {
      setQuickSubmitting(false);
    }
  };

  const historyColumns: ColumnDef<PipelineRunHistoryItem>[] = [
    {
      key: "run_id",
      header: "Run ID",
      render: (r) => <span className="mono">{r.run_id}</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (r) => (
        <StatusBadge tone={r.status === "succeeded" ? "success" : "error"} dot>
          {r.status}
        </StatusBadge>
      ),
    },
    {
      key: "folder",
      header: "Folder",
      render: (r) => r.input_dir_name,
    },
    {
      key: "shift",
      header: "Date Shift",
      render: (r) => (r.date_shift_enabled ? "Enabled" : "Off"),
    },
    {
      key: "accepted",
      header: "Accepted",
      align: "right",
      render: (r) => <span className="tabular">{formatNumber(r.totals?.accepted_rows)}</span>,
    },
    {
      key: "rejected",
      header: "Rejected",
      align: "right",
      render: (r) => <span className="tabular">{formatNumber(r.totals?.rejected_rows)}</span>,
    },
    {
      key: "duration",
      header: "Duration",
      align: "right",
      render: (r) => <span className="tabular">{formatDurationSeconds(r.started_at, r.completed_at)}</span>,
    },
    {
      key: "cohort",
      header: "Primary Count",
      align: "right",
      render: (r) => <span className="tabular">{r.primary_count_display ?? "—"}</span>,
    },
  ];

  if (statusRes.loading && !statusRes.data) {
    return <LoadingSkeleton cards={3} height={96} />;
  }

  if (statusRes.error) {
    return (
      <div className="stack-lg">
        <div className="page-header">
          <div>
            <h1 className="page-title">Data Pipeline</h1>
            <p className="page-subtitle">Inspect Medallion pipeline stages, execution logs, and run history.</p>
          </div>
        </div>
        <ErrorState message={statusRes.error} onRetry={statusRes.refetch} />
      </div>
    );
  }

  const latest = statusRes.data!.latest;

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Data Pipeline</h1>
          <p className="page-subtitle">
            End-to-end Medallion workflow backed by real backend status and execution locks.
          </p>
        </div>
        <div className="page-meta">
          <Button
            variant="secondary"
            onClick={() => {
              statusRes.refetch();
              qualityRes.refetch();
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Live Progress Strip */}
      <section className="card stack-md">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              Latest Execution{" "}
              {latest.run_id && <span className="mono" style={{ fontWeight: 500, color: "var(--color-text-secondary)" }}>#{latest.run_id}</span>}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--color-text-secondary)", marginTop: 2 }}>
              {latest.message ?? "No run executed yet."}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="tabular" style={{ fontSize: 13, fontWeight: 600 }}>
              {latest.progress_pct}%
            </span>
            <StatusBadge
              tone={
                latest.status === "succeeded"
                  ? "success"
                  : latest.status === "running"
                    ? "info"
                    : latest.status === "failed"
                      ? "error"
                      : "neutral"
              }
              dot
            >
              {latest.status}
            </StatusBadge>
          </div>
        </div>
        <div className="progress-track" role="progressbar" aria-valuenow={latest.progress_pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="progress-fill" style={{ width: `${Math.min(Math.max(latest.progress_pct, 0), 100)}%` }} />
        </div>
        {latest.error && (
          <div className="callout callout-error" role="alert">
            <strong>Non-sensitive error summary:</strong> {latest.error}
          </div>
        )}
      </section>

      {/* 7-Stage Flow */}
      <section className="stack-md">
        <h2 className="section-title" style={{ margin: 0 }}>Pipeline Stages</h2>
        <div className="pipeline-flow">
          {stages.map((stage, idx) => {
            const Icon =
              stage.status === "succeeded"
                ? CheckCircle2
                : stage.status === "running"
                  ? CircleDot
                  : stage.status === "failed"
                    ? XCircle
                    : Clock;
            const iconColor =
              stage.status === "succeeded"
                ? "var(--color-success)"
                : stage.status === "running"
                  ? "var(--color-primary)"
                  : stage.status === "failed"
                    ? "var(--color-error)"
                    : "var(--color-text-muted)";
            return (
              <button
                key={stage.id}
                type="button"
                className={`stage-card ${selectedStage.id === stage.id ? "selected" : ""}`}
                onClick={() => setSelectedStageId(stage.id)}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: "var(--color-text-secondary)" }}>
                    0{idx + 1}
                  </span>
                  <Icon size={16} style={{ color: iconColor }} aria-hidden="true" />
                </div>
                <div style={{ fontWeight: 600, fontSize: 13, color: "var(--color-text)" }}>
                  {stage.title}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--color-text-secondary)", marginTop: 4 }} className="tabular">
                  {stage.processed !== null ? `${formatNumber(stage.processed)} rows` : "—"}
                </div>
              </button>
            );
          })}
        </div>

        {/* Stage Detail Inspector */}
        <AnimatePresence mode="wait">
          <motion.div
            key={selectedStage.id}
            className="card"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
          >
            <div className="card-header">
              <div>
                <h3 className="card-title">{selectedStage.title} Stage Details</h3>
                <p className="card-description">{selectedStage.description}</p>
              </div>
              <StatusBadge
                tone={
                  (selectedStage.status === "succeeded"
                    ? "success"
                    : selectedStage.status === "running"
                      ? "info"
                      : selectedStage.status === "failed"
                        ? "error"
                        : "neutral") as BadgeTone
                }
              >
                {selectedStage.status}
              </StatusBadge>
            </div>
            <div className="grid-4">
              <div>
                <div className="stat-label">Records Processed</div>
                <div style={{ fontWeight: 600, fontSize: 16 }} className="tabular">
                  {formatNumber(selectedStage.processed)}
                </div>
              </div>
              <div>
                <div className="stat-label">Records Rejected</div>
                <div style={{ fontWeight: 600, fontSize: 16 }} className="tabular">
                  {selectedStage.rejected !== null ? formatNumber(selectedStage.rejected) : "—"}
                </div>
              </div>
              <div>
                <div className="stat-label">Run Started</div>
                <div style={{ fontSize: 13 }}>{formatTimestamp(selectedStage.startedAt)}</div>
              </div>
              <div>
                <div className="stat-label">Run Completed</div>
                <div style={{ fontSize: 13 }}>{formatTimestamp(selectedStage.completedAt)}</div>
              </div>
            </div>
            <p style={{ margin: "12px 0 0", fontSize: 12, color: "var(--color-text-secondary)" }}>
              Note: the backend records overall run start/completion timestamps rather than separate per-stage durations.
            </p>
          </motion.div>
        </AnimatePresence>
      </section>

      {/* Trigger Pipeline Run */}
      <section className="card stack-md">
        <div>
          <h3 className="card-title">Trigger Pipeline Run</h3>
          <p className="card-description">
            Run one-click against the detected default dataset or enter any compatible folder containing all four CSV files (<span className="mono">POST /api/pipeline/run</span>).
          </p>
        </div>
        <div className="grid-3">
          <label className="field" style={{ gridColumn: "span 2" }}>
            <span className="field-label">Input Folder Path</span>
            <input
              type="text"
              className="input mono"
              placeholder={defaultDatasetName ? `data/${defaultDatasetName}` : "/path/to/coherent-clinical-data-csv"}
              value={inputDir}
              onChange={(e) => setInputDir(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Max Date Shift (days)</span>
            <input
              type="number"
              className="input"
              min={0}
              max={3650}
              disabled={!enableDateShift}
              value={maxShiftDays}
              onChange={(e) => setMaxShiftDays(Number(e.target.value))}
            />
          </label>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={enableDateShift}
              onChange={(e) => setEnableDateShift(e.target.checked)}
            />
            Enable deterministic per-patient date shifting (bonus)
          </label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {canQuickRun && (
              <Button
                variant="primary"
                loading={quickSubmitting}
                onClick={() => void handleQuickRun()}
              >
                <Play size={14} aria-hidden="true" />
                Quick Run ({defaultDatasetName})
              </Button>
            )}
            <Button
              variant={canQuickRun ? "secondary" : "primary"}
              disabled={!inputDir.trim() || isRunning}
              loading={submitting}
              onClick={() => setConfirmOpen(true)}
            >
              <Play size={14} aria-hidden="true" />
              Run Custom Folder
            </Button>
          </div>
        </div>
        {!adminRes.data?.default_dataset_available && !adminRes.loading && (
          <div style={{ fontSize: 12.5, color: "var(--color-text-secondary)" }}>
            No default dataset detected on this host. If you&apos;re viewing the hosted Vercel preview,
            connect a live FastAPI backend in <strong>Settings</strong> (or run locally at{" "}
            <span className="mono">http://127.0.0.1:5173/pipeline</span>) to execute new pipeline runs.
          </div>
        )}
      </section>

      {/* Example Input -> Output Walkthrough */}
      <ExampleWalkthrough />

      {/* Run History Table */}
      <section className="stack-md">
        <h2 className="section-title" style={{ margin: 0 }}>Run History</h2>
        <DataTable
          columns={historyColumns}
          rows={statusRes.data!.history}
          rowKey={(r, i) => `${r.run_id}-${i}`}
          pageSize={8}
          emptyTitle="No pipeline runs recorded"
          emptyDescription="Trigger your first run above or via clinical-pipeline CLI."
        />
      </section>

      <ConfirmationDialog
        open={confirmOpen}
        title="Start Pipeline Execution?"
        description={`This will ingest "${inputDir.trim()}" and atomically rebuild the Gold DuckDB database${enableDateShift ? ` with ±${maxShiftDays}-day deterministic date shifting` : ""}.`}
        confirmLabel="Start Run"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleTriggerRun}
      />
    </div>
  );
}
