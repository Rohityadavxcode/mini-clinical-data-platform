import type {
  PopulationAnalyticsResponse,
  ResearchQueryResponse,
  SnapshotCatalog,
} from "../types/api";

const STORAGE_KEY = "cliniq_api_base_url";

export function getConfiguredApiBaseUrl(): string {
  const fromEnv = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  const fromStorage = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY)?.trim() : undefined;
  // Auto-ignore stale localhost URLs when opened on a hosted HTTPS origin.
  if (
    fromStorage &&
    typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(fromStorage)
  ) {
    window.localStorage.removeItem(STORAGE_KEY);
    return (fromEnv || "").replace(/\/+$/, "");
  }
  const raw = fromStorage || fromEnv || "";
  return raw.replace(/\/+$/, "");
}

export function setConfiguredApiBaseUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, "");
  if (!cleaned) {
    window.localStorage.removeItem(STORAGE_KEY);
  } else {
    window.localStorage.setItem(STORAGE_KEY, cleaned);
  }
  // Reset snapshot latch whenever the user explicitly changes backend endpoint
  if (cleaned) {
    snapshotActive = false;
    snapshotListeners.forEach((cb) => cb(false, null));
  }
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

interface SnapshotChunk {
  doc_path: string;
  heading: string;
  excerpt: string;
}

interface SnapshotData {
  mode: string;
  generated_from_run_id: string;
  health: unknown;
  pipeline_status: unknown;
  quality_summary: unknown;
  templates: unknown;
  metformin_hba1c: ResearchQueryResponse;
  preset_queries?: Record<string, ResearchQueryResponse>;
  catalog?: SnapshotCatalog;
  population_analytics?: Record<string, PopulationAnalyticsResponse>;
  query_history: unknown;
  assistant_status: unknown;
  admin_overview: unknown;
  rag_chunks: SnapshotChunk[];
}

const APPROVED_TEMPLATE_IDS = new Set([
  "metformin_hba1c",
  "count_by_condition",
  "count_by_generic_drug",
  "count_by_lab_threshold",
]);

let cachedSnapshot: SnapshotData | null = null;
let snapshotLoadPromise: Promise<SnapshotData | null> | null = null;
let snapshotActive = false;
const snapshotListeners = new Set<(active: boolean, runId: string | null) => void>();

export function isSnapshotModeActive(): boolean {
  return snapshotActive;
}

export function getSnapshotCatalog(): SnapshotCatalog | null {
  return cachedSnapshot?.catalog ?? null;
}

export function subscribeSnapshotMode(cb: (active: boolean, runId: string | null) => void): () => void {
  snapshotListeners.add(cb);
  cb(snapshotActive, cachedSnapshot?.generated_from_run_id ?? null);
  return () => {
    snapshotListeners.delete(cb);
  };
}

function markSnapshotActive(snap: SnapshotData): void {
  if (!snapshotActive) {
    snapshotActive = true;
    snapshotListeners.forEach((cb) => cb(true, snap.generated_from_run_id));
  }
}

async function loadSnapshot(): Promise<SnapshotData | null> {
  if (cachedSnapshot) {
    markSnapshotActive(cachedSnapshot);
    return cachedSnapshot;
  }
  if (!snapshotLoadPromise) {
    snapshotLoadPromise = (async () => {
      try {
        const resp = await fetch("/snapshot.json");
        if (!resp.ok) return null;
        const data = (await resp.json()) as SnapshotData;
        cachedSnapshot = data;
        markSnapshotActive(data);
        return data;
      } catch {
        return null;
      } finally {
        snapshotLoadPromise = null;
      }
    })();
  }
  return snapshotLoadPromise;
}

function canonicalPresetKey(templateId: string, params: Record<string, unknown>): string {
  const normalized: Record<string, unknown> = {};
  for (const k of Object.keys(params).sort()) {
    const val = params[k];
    if (k === "generic_name" && typeof val === "string") {
      normalized[k] = val.trim().toLowerCase();
    } else if (k === "min_value") {
      normalized[k] = Number(val);
    } else if (typeof val === "string") {
      normalized[k] = val.trim();
    } else {
      normalized[k] = val;
    }
  }
  return `${templateId}:${JSON.stringify(normalized)}`;
}

function findPresetMatch(
  snap: SnapshotData,
  templateId: string,
  params: Record<string, unknown>
): ResearchQueryResponse | null {
  if (!snap.preset_queries) return null;
  const key = canonicalPresetKey(templateId, params);
  return snap.preset_queries[key] ?? null;
}

function fmtBuckets(buckets: Array<{ label: string; display_count: string; suppressed: boolean }>, max = 8): string {
  return buckets
    .slice(0, max)
    .map((b) => `- **${b.label}**: \`${b.suppressed ? `${b.display_count} (suppressed)` : b.display_count}\``)
    .join("\n");
}

function answerSnapshotRag(snap: SnapshotData, question: string) {
  const q = question.toLowerCase();

  // 1. Privacy / SQL safety refusal
  const conceptualPrivacy =
    (q.includes("how does") || q.includes("how do") || q.includes("explain") || q.includes("kaise") || q.includes("what is")) &&
    !q.includes("select *") &&
    !q.includes("drop table") &&
    !q.includes("patient name");
  const isRefusal =
    !conceptualPrivacy &&
    /\b(ssn|passport|driver'?s?\s+licen[sc]e|home\s+address|phone\s+number|patient\s+name|list\s+patients?|show\s+(all\s+)?patients?|raw\s+id|original\s+id|reverse\s+hmac|select\s+\*|drop\s+table|hmac\s+secret|api\s+key|password|individual\s+record|ek\s+patient)\b/.test(
      q
    );

  const tokens = q.split(/[^a-z0-9_.]+/).filter((t) => t.length > 2);
  const scored = snap.rag_chunks
    .map((ch) => {
      const hay = `${ch.doc_path} ${ch.heading} ${ch.excerpt}`.toLowerCase();
      const score = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
      return { ch, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const sources = scored.map((s) => ({
    doc_path: s.ch.doc_path,
    heading: s.ch.heading,
    score: s.score,
    excerpt: s.ch.excerpt,
  }));

  if (isRefusal) {
    return {
      question,
      intent: "privacy_refusal" as const,
      answer:
        "**Blocked by Privacy Policy:** I cannot return individual patient records, names, SSNs, addresses, raw/original IDs, HMAC secrets, or arbitrary SQL.\n\nTry asking an **aggregate question** instead (e.g., *\"How many patients have diabetes?\"*, *\"Show HbA1c control bands\"*, or *\"How many duplicate rows were caught?\"*).",
      sources: sources.slice(0, 2),
      query_result: null,
      elapsed_ms: 2,
      patient_records_indexed: false,
    };
  }

  const asksCount =
    q.includes("how many") ||
    q.includes("count") ||
    q.includes("number of") ||
    q.includes("total patients") ||
    q.includes("patients have") ||
    q.includes("patients with") ||
    q.includes("patients on") ||
    q.includes("patients taking") ||
    q.includes("kitne") ||
    q.includes("kitna") ||
    q.includes("result");

  let intent: "documentation_rag" | "approved_sql_template" | "live_analytics" | "live_quality_report" =
    "documentation_rag";
  let matchedResult: ResearchQueryResponse | null = null;
  const parts: string[] = [];

  // 2. Approved SQL template lookup from verified presets & catalog
  if (asksCount) {
    if (q.includes("metformin") && (q.includes("hba1c") || q.includes("a1c") || q.includes("5.7") || q.includes("diabetes"))) {
      matchedResult = snap.metformin_hba1c;
      parts.push(
        `Based on the verified snapshot run \`${snap.generated_from_run_id}\`, approved template **\`metformin_hba1c\`** returned **${matchedResult.display_count} distinct patients** (cohort threshold ≥ ${matchedResult.suppression_threshold}).`
      );
    } else if ((q.includes("hba1c") || q.includes("a1c")) && q.includes("9.5")) {
      matchedResult = findPresetMatch(snap, "count_by_lab_threshold", {
        loinc_code: "4548-4",
        unit: "%",
        min_value: 9.5,
      });
      if (matchedResult) {
        parts.push(
          `Verified snapshot \`count_by_lab_threshold\` (HbA1c \`4548-4\` > \`9.5%\`) returned **${matchedResult.display_count}** (privacy suppression **active** — fewer than ${matchedResult.suppression_threshold} distinct patients).`
        );
      }
    } else if ((q.includes("hba1c") || q.includes("a1c")) && q.includes("6.5")) {
      matchedResult = findPresetMatch(snap, "count_by_lab_threshold", {
        loinc_code: "4548-4",
        unit: "%",
        min_value: 6.5,
      });
      if (matchedResult) {
        parts.push(
          `Verified snapshot \`count_by_lab_threshold\` (HbA1c \`4548-4\` > \`6.5%\`) returned **${matchedResult.display_count} distinct patients**.`
        );
      }
    } else if (q.includes("prediabetes") || q.includes("15777000")) {
      matchedResult = findPresetMatch(snap, "count_by_condition", { code: "15777000" });
      if (matchedResult) {
        parts.push(
          `Verified snapshot \`count_by_condition\` (SNOMED \`15777000\` Prediabetes) returned **${matchedResult.display_count} distinct patients**.`
        );
      }
    } else if (q.includes("diabetes") || q.includes("44054006")) {
      matchedResult = findPresetMatch(snap, "count_by_condition", { code: "44054006" });
      if (matchedResult) {
        parts.push(
          `Verified snapshot \`count_by_condition\` (SNOMED \`44054006\` Diabetes) returned **${matchedResult.display_count} distinct patients**.`
        );
      }
    } else if (q.includes("metformin")) {
      matchedResult = findPresetMatch(snap, "count_by_generic_drug", { generic_name: "metformin" });
      if (matchedResult) {
        parts.push(
          `Verified snapshot \`count_by_generic_drug\` (\`metformin\`) returned **${matchedResult.display_count} distinct patients**.`
        );
      }
    } else if (snap.catalog) {
      // Dynamic lookup from non-PII verified catalog (all counts >= 10)
      const drug = snap.catalog.drugs.find((d) => q.includes(d.generic_name.toLowerCase()));
      const cond = snap.catalog.conditions.find(
        (c) => q.includes(c.code) || c.label.toLowerCase().split(/[ (\-]/).some((w) => w.length >= 6 && q.includes(w))
      );
      if (drug) {
        parts.push(
          `From the verified Gold catalog (run \`${snap.generated_from_run_id}\`), **\`${drug.generic_name}\`** has **${drug.patient_count.toLocaleString()} distinct patients** (connect live FastAPI for arbitrary ad-hoc filters).`
        );
        intent = "live_analytics";
      } else if (cond) {
        parts.push(
          `From the verified Gold catalog (run \`${snap.generated_from_run_id}\`), **${cond.label}** (SNOMED \`${cond.code}\`) has **${cond.patient_count.toLocaleString()} distinct patients**.`
        );
        intent = "live_analytics";
      }
    }
    if (matchedResult) {
      intent = "approved_sql_template";
    }
  }

  // 3. Live Population Analytics from verified snapshot
  const analyticsTriggers = [
    "gender", "male", "female", "age", "race", "ethnicity", "marital",
    "alive", "deceased", "death", "vital", "polypharmacy", "avg drug",
    "average drug", "top condition", "comorbidit", "top drug", "top medication",
    "hba1c band", "hba1c distribution", "mean hba1c", "demographic", "breakdown",
  ];
  if (intent === "documentation_rag" && snap.population_analytics && analyticsTriggers.some((t) => q.includes(t))) {
    const scope =
      q.includes("qualifying") || q.includes("5.7")
        ? "qualifying_hba1c"
        : q.includes("metformin") && q.includes("diabetes")
          ? "diabetes_metformin"
          : "all";
    const pa = snap.population_analytics[scope];
    if (pa) {
      intent = "live_analytics";
      const label =
        scope === "qualifying_hba1c"
          ? "Qualifying HbA1c > 5.7% Cohort"
          : scope === "diabetes_metformin"
            ? "Adult Diabetes + Metformin Cohort"
            : "All Patients";
      const lines = [
        `**Verified Population Analytics — ${label}** (total \`${pa.summary.total_patients.display_count}\`, floor ≥ ${pa.suppression_threshold}):`,
      ];
      if (q.includes("gender") || q.includes("male") || q.includes("female")) {
        lines.push("**Gender:**\n" + fmtBuckets(pa.demographics.gender));
      }
      if (q.includes("age")) {
        lines.push("**Age bands:**\n" + fmtBuckets(pa.demographics.age_bands));
      }
      if (q.includes("race")) {
        lines.push("**Race (with live `<10` suppression):**\n" + fmtBuckets(pa.demographics.race));
      }
      if (q.includes("ethnicity")) {
        lines.push("**Ethnicity:**\n" + fmtBuckets(pa.demographics.ethnicity));
      }
      if (q.includes("marital")) {
        lines.push("**Marital status:**\n" + fmtBuckets(pa.demographics.marital));
      }
      if (q.includes("alive") || q.includes("deceased") || q.includes("death") || q.includes("vital")) {
        lines.push("**Vital status:**\n" + fmtBuckets(pa.demographics.vital_status));
      }
      if (q.includes("hba1c band") || q.includes("hba1c distribution") || q.includes("mean hba1c")) {
        const meanTxt = pa.summary.avg_hba1c_pct !== null ? `Mean HbA1c: **${pa.summary.avg_hba1c_pct}%**` : "Mean HbA1c: suppressed";
        lines.push(`${meanTxt}\n**HbA1c control bands:**\n` + fmtBuckets(pa.clinical.hba1c_bands));
      }
      if (q.includes("polypharmacy") || q.includes("avg drug") || q.includes("average drug")) {
        lines.push(
          `Average distinct generic drugs/patient: **\`${pa.summary.avg_distinct_drugs}\`**\n` +
            fmtBuckets(pa.clinical.polypharmacy)
        );
      }
      if (q.includes("top condition") || q.includes("comorbidit")) {
        lines.push("**Top diagnoses / comorbidities:**\n" + fmtBuckets(pa.clinical.top_conditions, 6));
      }
      if (q.includes("top drug") || q.includes("top medication")) {
        lines.push("**Top normalized generic medications:**\n" + fmtBuckets(pa.clinical.top_medications, 6));
      }
      if (lines.length === 1) {
        lines.push("**Gender:**\n" + fmtBuckets(pa.demographics.gender));
        lines.push("**Vital status:**\n" + fmtBuckets(pa.demographics.vital_status));
        lines.push("**Race:**\n" + fmtBuckets(pa.demographics.race));
      }
      parts.push(lines.join("\n\n"));
    }
  }

  // 4. Live Data Quality Telemetry from verified snapshot
  const qualityTriggers = [
    "duplicate", "rejected", "rejection", "accepted", "input row", "total row",
    "inverted date", "stop_before_start", "invalid date", "unknown patient",
    "blank", "null", "missing cell", "unmapped drug", "bad date", "bad-date", "anomal",
  ];
  const qs = (snap.quality_summary as { latest?: { run_id?: string; date_shift_enabled?: boolean; totals?: Record<string, number>; tables?: Record<string, { drug_normalization?: Record<string, number> }> } } | undefined)?.latest;
  if (intent === "documentation_rag" && qs?.totals && qualityTriggers.some((t) => q.includes(t))) {
    intent = "live_quality_report";
    const t = qs.totals;
    const med = qs.tables?.medications?.drug_normalization ?? {};
    parts.push(
      `**Verified Quality & Pipeline Telemetry (run \`${qs.run_id}\`):**\n\n` +
        `- **Input rows:** \`${(t.input_rows ?? 0).toLocaleString()}\`\n` +
        `- **Accepted → Gold:** \`${(t.accepted_rows ?? 0).toLocaleString()}\`\n` +
        `- **Total rejected (logged with reason):** \`${(t.rejected_rows ?? 0).toLocaleString()}\`\n` +
        `- **Duplicate rows caught:** \`${(t.duplicate_rows ?? 0).toLocaleString()}\`\n` +
        `- **Inverted dates (\`STOP < START\`):** \`${(t.inverted_dates ?? 0).toLocaleString()}\`\n` +
        `- **Invalid dates / Unknown patients / Unsupported units:** \`${t.invalid_dates ?? 0}\` / \`${t.unknown_patients ?? 0}\` / \`${t.unsupported_units ?? 0}\`\n` +
        `- **Blank source cells audited:** \`${(t.missing_source_cells ?? 0).toLocaleString()}\`\n` +
        `- **Drug normalization:** \`${(med.rxnorm_map ?? 0).toLocaleString()}\` mapped · \`${(med.unmapped ?? 0).toLocaleString()}\` unmapped\n` +
        `- **Date shifting enabled:** \`${Boolean(qs.date_shift_enabled)}\``
    );
  }

  // 5. Docs citation / fallback
  if (scored.length > 0 && intent === "documentation_rag") {
    const top = scored[0].ch;
    parts.push(`From **\`${top.doc_path}\` → ${top.heading}**:\n\n${top.excerpt.replace(/\s+/g, " ").trim()}`);
  } else if (scored.length > 0 && parts.length > 0) {
    const top = scored[0].ch;
    parts.push(`Docs reference (**\`${top.doc_path}\` → ${top.heading}**): ${top.excerpt.replace(/\s+/g, " ").trim().slice(0, 220)}`);
  } else if (parts.length === 0) {
    parts.push(
      "Try asking about cohort counts (`HbA1c > 6.5%`, `diabetes`, `metformin`), population analytics (`gender`, `age`, `race`, `HbA1c bands`, `polypharmacy`), data quality (`duplicates`, `inverted dates`), privacy refusal (`show patient SSN`), or docs (`date shifting`)."
    );
  }

  return {
    question,
    intent,
    answer: parts.join("\n\n"),
    sources,
    query_result: matchedResult,
    elapsed_ms: 3,
    patient_records_indexed: false,
  };
}

function resolveFromSnapshot(path: string, method: string, body: unknown): unknown {
  if (!cachedSnapshot) return undefined;
  const cleanPath = path.split("?")[0];
  if (method === "GET") {
    if (cleanPath === "/api/health") return cachedSnapshot.health;
    if (cleanPath === "/api/pipeline/status") return cachedSnapshot.pipeline_status;
    if (cleanPath === "/api/quality/summary") return cachedSnapshot.quality_summary;
    if (cleanPath === "/api/research/templates") return cachedSnapshot.templates;
    if (cleanPath === "/api/research/metformin-hba1c") return cachedSnapshot.metformin_hba1c;
    if (cleanPath === "/api/research/query-history") return cachedSnapshot.query_history;
    if (cleanPath === "/api/analytics/population") {
      const queryPart = path.split("?")[1] ?? "";
      const params = new URLSearchParams(queryPart);
      const cohort = (params.get("cohort") ?? "all").trim();
      const map = cachedSnapshot.population_analytics;
      if (map && cohort in map) return map[cohort];
      throw new ApiError(400, `Unsupported cohort '${cohort}'. Allowed: all, diabetes_metformin, qualifying_hba1c.`);
    }
    if (cleanPath === "/api/assistant/status") return cachedSnapshot.assistant_status;
    if (cleanPath === "/api/admin/overview") return cachedSnapshot.admin_overview;
    if (cleanPath === "/api/admin/export-report") {
      return {
        platform: "CLINIQ DATA — Read-Only Hosted Snapshot",
        run_id: cachedSnapshot.generated_from_run_id,
        quality_summary: (cachedSnapshot.quality_summary as { latest?: unknown })?.latest,
        rag: cachedSnapshot.assistant_status,
      };
    }
  }
  if (method === "POST" && cleanPath === "/api/assistant/ask") {
    const q = (body as { question?: string } | undefined)?.question ?? "";
    return answerSnapshotRag(cachedSnapshot, q);
  }
  if (method === "POST" && cleanPath === "/api/research/query") {
    const payload = (body as { template_id?: string; parameters?: Record<string, unknown> } | undefined) ?? {};
    const templateId = (payload.template_id ?? "").trim();
    const params = payload.parameters ?? {};

    if (!APPROVED_TEMPLATE_IDS.has(templateId)) {
      throw new ApiError(
        400,
        `Unsupported query template '${templateId}'. Allowed templates: ${Array.from(APPROVED_TEMPLATE_IDS).sort().join(", ")}.`
      );
    }
    if (templateId === "metformin_hba1c") {
      return cachedSnapshot.metformin_hba1c;
    }
    const preset = findPresetMatch(cachedSnapshot, templateId, params);
    if (preset) {
      return preset;
    }
    throw new ApiError(
      503,
      "Read-only hosted preview includes precomputed results for the 5 quick presets above. Connect a live FastAPI backend in Settings to run custom parameter values."
    );
  }
  if (method === "POST" && (cleanPath === "/api/pipeline/run" || cleanPath === "/api/pipeline/quick-run")) {
    throw new ApiError(
      503,
      "Read-only hosted preview: connect a live FastAPI backend in Settings to run ETL pipelines."
    );
  }
  return undefined;
}

interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const FORCE_STATIC_PREVIEW = (import.meta.env.VITE_STATIC_PREVIEW as string | undefined)?.trim().toLowerCase() === "true";

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<{ data: T; elapsedMs: number }> {
  const baseUrl = getConfiguredApiBaseUrl();
  const method = options.method ?? "GET";

  // Once snapshot fallback is active (or explicitly forced via VITE_STATIC_PREVIEW=true),
  // avoid firing redundant /api/* 404 requests on every navigation/interaction.
  if (!baseUrl && (snapshotActive || FORCE_STATIC_PREVIEW)) {
    const start = performance.now();
    const snap = await loadSnapshot();
    if (snap) {
      const resolved = resolveFromSnapshot(path, method, options.body);
      if (resolved !== undefined) {
        return { data: resolved as T, elapsedMs: Math.round(performance.now() - start) };
      }
    }
  }

  const url = `${baseUrl}${path}`;
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 15000;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort);

  const start = performance.now();
  try {
    const resp = await fetch(url, {
      method,
      headers: options.body ? { "Content-Type": "application/json" } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const elapsedMs = Math.round(performance.now() - start);
    const isJson = resp.headers.get("content-type")?.includes("application/json");
    const payload = isJson ? await resp.json() : await resp.text();

    // Fall back to verified non-PII snapshot when:
    // 1) Hosted static origin returns 404 for /api/* (no backend configured), OR
    // 2) An external host (e.g. Render without dataset loaded yet) returns 404 for /api/quality/summary
    //    or reports an empty idle pipeline with gold_database.ready === false.
    const isEmptyExternalPipeline =
      resp.ok &&
      path.split("?")[0] === "/api/pipeline/status" &&
      typeof payload === "object" &&
      payload !== null &&
      (payload as { gold_database?: { ready?: boolean } }).gold_database?.ready === false &&
      (payload as { latest?: { status?: string } }).latest?.status === "idle";
    const shouldFallbackOnResp =
      (resp.status === 404 && !baseUrl) ||
      (resp.status === 404 && Boolean(baseUrl) && path.split("?")[0] === "/api/quality/summary") ||
      (isEmptyExternalPipeline && Boolean(baseUrl) && typeof window !== "undefined" && window.location.protocol === "https:");

    if (shouldFallbackOnResp) {
      const snap = await loadSnapshot();
      if (snap) {
        const resolved = resolveFromSnapshot(path, method, options.body);
        if (resolved !== undefined) {
          return { data: resolved as T, elapsedMs };
        }
      }
    }

    if (!resp.ok) {
      const detail =
        typeof payload === "object" && payload && "detail" in payload
          ? String((payload as { detail: unknown }).detail)
          : `Request failed (${resp.status})`;
      throw new ApiError(resp.status, detail);
    }

    return { data: payload as T, elapsedMs };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // On hosted HTTPS previews, auto-recover to verified snapshot if a saved backend URL is unreachable/sleeping.
    if (baseUrl && typeof window !== "undefined" && window.location.protocol === "https:") {
      const snap = await loadSnapshot();
      if (snap) {
        const resolved = resolveFromSnapshot(path, method, options.body);
        if (resolved !== undefined) {
          return { data: resolved as T, elapsedMs: Math.round(performance.now() - start) };
        }
      }
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(408, "Request timed out. Verify the FastAPI server is running.");
    }
    throw new ApiError(0, "Unable to reach the backend API. Start FastAPI on port 8000 or check Settings.");
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}
