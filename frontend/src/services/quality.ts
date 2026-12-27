import { apiRequest } from "./api";
import type { QualitySummaryResponse } from "../types/api";

export const fetchQualitySummary = (signal?: AbortSignal) =>
  apiRequest<QualitySummaryResponse>("/api/quality/summary", { signal });
