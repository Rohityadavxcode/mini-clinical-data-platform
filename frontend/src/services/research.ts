import { apiRequest } from "./api";
import type { QueryHistoryResponse, ResearchQueryResponse, TemplatesResponse } from "../types/api";

export const fetchTemplates = (signal?: AbortSignal) =>
  apiRequest<TemplatesResponse>("/api/research/templates", { signal });

export const fetchMetforminCohort = (signal?: AbortSignal) =>
  apiRequest<ResearchQueryResponse>("/api/research/metformin-hba1c", { signal });

export const executeResearchTemplate = (
  template_id: string,
  parameters: Record<string, string | number>
) =>
  apiRequest<ResearchQueryResponse>("/api/research/query", {
    method: "POST",
    body: { template_id, parameters },
  });

export const fetchQueryHistory = (limit = 50, signal?: AbortSignal) =>
  apiRequest<QueryHistoryResponse>(`/api/research/query-history?limit=${limit}`, { signal });
