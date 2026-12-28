import { apiRequest } from "./api";
import type { AnalyticsCohortScope, PopulationAnalyticsResponse } from "../types/api";

export const fetchPopulationAnalytics = (cohort: AnalyticsCohortScope = "all", signal?: AbortSignal) =>
  apiRequest<PopulationAnalyticsResponse>(`/api/analytics/population?cohort=${encodeURIComponent(cohort)}`, {
    signal,
  });
