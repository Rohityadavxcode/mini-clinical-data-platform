const STORAGE_KEY = "cliniq_api_base_url";

export function getConfiguredApiBaseUrl(): string {
  const fromEnv = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  const fromStorage = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY)?.trim() : undefined;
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
  metformin_hba1c: unknown;
  query_history: unknown;
  assistant_status: unknown;
  admin_overview: unknown;
  rag_chunks: SnapshotChunk[];
}

let cachedSnapshot: SnapshotData | null = null;
let snapshotActive = false;
const snapshotListeners = new Set<(active: boolean, runId: string | null) => void>();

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
  if (cachedSnapshot) return cachedSnapshot;
  try {
    const resp = await fetch("/snapshot.json");
    if (!resp.ok) return null;
    const data = (await resp.json()) as SnapshotData;
    cachedSnapshot = data;
    markSnapshotActive(data);
    return data;
  } catch {
    return null;
  }
}

function answerSnapshotRag(snap: SnapshotData, question: string) {
  const tokens = question
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 2);
  const scored = snap.rag_chunks
    .map((ch) => {
      const hay = `${ch.doc_path} ${ch.heading} ${ch.excerpt}`.toLowerCase();
      const score = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
      return { ch, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const q = question.toLowerCase();
  const asksMetforminCohort =
    (q.includes("how many") || q.includes("count") || q.includes("result")) &&
    q.includes("metformin");

  const primary = snap.metformin_hba1c as { display_count?: string; suppressed?: boolean; suppression_threshold?: number } | null;
  const parts: string[] = [];
  if (asksMetforminCohort && primary) {
    parts.push(
      `From the verified read-only snapshot (run \`${snap.generated_from_run_id}\`), the approved \`metformin_hba1c\` template returned **${primary.display_count} distinct patients** (threshold ≥ ${primary.suppression_threshold}).`
    );
  }
  if (scored.length > 0) {
    const top = scored[0].ch;
    parts.push(`From **\`${top.doc_path}\` → ${top.heading}**:\n\n${top.excerpt.replace(/\s+/g, " ").trim()}`);
  } else if (parts.length === 0) {
    parts.push(
      "No matching passage found in the snapshot docs index. Try asking about diabetes (44054006), metformin, HbA1c (4548-4), HMAC privacy, or date shifting."
    );
  }

  return {
    question,
    intent: asksMetforminCohort ? "approved_sql_template" : "documentation_rag",
    answer: parts.join("\n\n"),
    sources: scored.map((s) => ({
      doc_path: s.ch.doc_path,
      heading: s.ch.heading,
      score: s.score,
      excerpt: s.ch.excerpt,
    })),
    query_result: asksMetforminCohort ? snap.metformin_hba1c : null,
    elapsed_ms: 4,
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
  if (method === "POST" && (cleanPath === "/api/pipeline/run" || cleanPath === "/api/pipeline/quick-run")) {
    throw new ApiError(
      503,
      "Read-only hosted preview: connect a live FastAPI backend in Settings to run ETL pipelines."
    );
  }
  if (method === "POST" && cleanPath === "/api/research/query") {
    throw new ApiError(
      503,
      "Read-only hosted preview: connect a live FastAPI backend in Settings to execute ad-hoc template queries."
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

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<{ data: T; elapsedMs: number }> {
  const baseUrl = getConfiguredApiBaseUrl();
  const method = options.method ?? "GET";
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

    // Only fall back to static non-PII snapshot when no custom backend URL is set
    // and the hosted static origin returns 404 for /api/*.
    if (resp.status === 404 && !baseUrl) {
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
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(408, "Request timed out. Verify the FastAPI server is running.");
    }
    throw new ApiError(0, "Unable to reach the backend API. Start FastAPI on port 8000 or check Settings.");
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}
