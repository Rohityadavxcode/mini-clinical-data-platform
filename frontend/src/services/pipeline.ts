import { apiRequest } from "./api";
import type { HealthResponse, PipelineRunRequest, PipelineRunResponse, PipelineStatusResponse } from "../types/api";

export const fetchHealth = (signal?: AbortSignal) =>
  apiRequest<HealthResponse>("/api/health", { signal });

export const fetchPipelineStatus = (signal?: AbortSignal) =>
  apiRequest<PipelineStatusResponse>("/api/pipeline/status", { signal });

export const triggerPipelineRun = (payload: PipelineRunRequest) =>
  apiRequest<PipelineRunResponse>("/api/pipeline/run", {
    method: "POST",
    body: payload,
    timeoutMs: 25000,
  });
