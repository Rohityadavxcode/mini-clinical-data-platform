import { apiRequest } from "./api";
import type {
  AdminOverviewResponse,
  AssistantAskResponse,
  AssistantStatusResponse,
  PipelineRunResponse,
} from "../types/api";

export const fetchAssistantStatus = (signal?: AbortSignal) =>
  apiRequest<AssistantStatusResponse>("/api/assistant/status", { signal });

export const askAssistant = (question: string) =>
  apiRequest<AssistantAskResponse>("/api/assistant/ask", {
    method: "POST",
    body: { question },
  });

export const fetchAdminOverview = (signal?: AbortSignal) =>
  apiRequest<AdminOverviewResponse>("/api/admin/overview", { signal });

export const triggerQuickPipelineRun = (enable_date_shift = false) =>
  apiRequest<PipelineRunResponse>("/api/pipeline/quick-run", {
    method: "POST",
    body: { enable_date_shift },
    timeoutMs: 25000,
  });

export const fetchGovernanceExport = () =>
  apiRequest<Record<string, unknown>>("/api/admin/export-report");
