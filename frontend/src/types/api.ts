export interface HealthResponse {
  status: string;
  gold_db_ready: boolean;
  min_cohort_size: number;
  auth_implemented: boolean;
}

export interface PipelineLatestStatus {
  run_id?: string;
  status: "idle" | "running" | "succeeded" | "failed";
  stage: string;
  progress_pct: number;
  message?: string;
  input_dir_name?: string;
  date_shift_enabled?: boolean;
  started_at?: string;
  updated_at?: string;
  completed_at?: string | null;
  error?: string | null;
}

export interface QualityTotals {
  input_rows: number;
  accepted_rows: number;
  rejected_rows: number;
  duplicate_rows: number;
  invalid_dates: number;
  inverted_dates: number;
  unknown_patients: number;
  unsupported_units: number;
  missing_required_fields: number;
  missing_source_cells: number;
}

export interface PipelineRunHistoryItem {
  run_id: string;
  status: "succeeded" | "failed";
  started_at: string;
  completed_at: string;
  input_dir_name: string;
  date_shift_enabled?: boolean;
  totals?: QualityTotals;
  primary_count_display?: string;
  primary_suppressed?: boolean;
  error?: string;
}

export interface GoldDatabaseInfo {
  ready: boolean;
  tables: Record<string, number>;
  metadata: Record<string, string>;
  top_generic_medications?: Array<{ generic_name: string; rows: number }>;
}

export interface PipelineStatusResponse {
  active: boolean;
  latest: PipelineLatestStatus;
  history: PipelineRunHistoryItem[];
  gold_database: GoldDatabaseInfo;
}

export interface PipelineRunRequest {
  input_dir: string;
  enable_date_shift: boolean;
  date_shift_max_days?: number;
}

export interface PipelineRunResponse {
  status: string;
  message: string;
  input_dir_name: string;
  date_shift_enabled: boolean;
}

export interface TableQualitySummary {
  input_rows: number;
  accepted_rows: number;
  rejected_rows: number;
  null_counts: Record<string, number>;
  rejections_by_reason: Record<string, number>;
  drug_normalization?: Record<string, number>;
  hba1c_accepted_rows?: number;
  hba1c_unit?: string;
  hba1c_min?: number | null;
  hba1c_max?: number | null;
}

export interface SuppressionValue {
  count: number | null;
  display_count: string;
  suppressed: boolean;
  suppression_threshold: number;
}

export interface ResearchQueryResponse extends SuppressionValue {
  query_id: string;
  template_id: string;
  parameters: Record<string, string | number>;
  executed_at: string;
  funnel?: {
    total_patients: SuppressionValue;
    diabetes_44054006: SuppressionValue;
    metformin_any: SuppressionValue;
    adult_diabetes_and_metformin: SuppressionValue;
    qualifying_post_metformin_hba1c_gt_5_7: SuppressionValue;
  };
  rules?: Record<string, string | number>;
}

export interface QualityReport {
  run_id: string;
  status: string;
  started_at: string;
  completed_at: string;
  input_dir_name: string;
  date_shift_enabled: boolean;
  date_shift_max_days: number;
  gold_row_counts: Record<string, number>;
  totals: QualityTotals;
  tables: Record<string, TableQualitySummary>;
  primary_query: ResearchQueryResponse;
}

export interface QualityTrendPoint {
  run_id: string;
  started_at: string;
  status: string;
  totals: QualityTotals;
  date_shift_enabled: boolean;
}

export interface QualitySummaryResponse {
  latest: QualityReport;
  trends: QualityTrendPoint[];
}

export interface ApprovedTemplate {
  template_id: string;
  title: string;
  description: string;
  parameters: Record<string, string>;
}

export interface TemplatesResponse {
  min_cohort_size: number;
  templates: ApprovedTemplate[];
}

export interface QueryAuditItem {
  query_id: string;
  template_id: string;
  parameters: Record<string, string | number>;
  actor: string;
  executed_at: string;
  display_count: string;
  suppressed: boolean;
  suppression_threshold: number;
}

export interface QueryHistoryResponse {
  items: QueryAuditItem[];
}

export interface AssistantStatusResponse {
  ready: boolean;
  mode: string;
  documents_indexed: number;
  chunks_indexed: number;
  files: string[];
  patient_records_indexed: boolean;
  llm_sql_generation: boolean;
}

export interface AssistantSource {
  doc_path: string;
  heading: string;
  score: number;
  excerpt: string;
}

export interface AssistantAskResponse {
  question: string;
  intent:
    | "documentation_rag"
    | "approved_sql_template"
    | "live_analytics"
    | "live_quality_report"
    | "privacy_refusal";
  answer: string;
  sources: AssistantSource[];
  query_result: ResearchQueryResponse | null;
  elapsed_ms: number;
  patient_records_indexed: boolean;
}

export interface AdminOverviewResponse {
  gold_db_ready: boolean;
  gold_db_size_mb: number;
  gold_parquet_files: number;
  rejection_parquet_files: number;
  audit_log_entries: number;
  default_dataset_available: boolean;
  default_dataset_name: string | null;
  hmac_secret_configured: boolean;
  auth_implemented: boolean;
  rag: AssistantStatusResponse;
}

export interface SnapshotCatalog {
  conditions: Array<{ code: string; label: string; patient_count: number }>;
  drugs: Array<{ generic_name: string; patient_count: number }>;
  labs: Array<{ loinc_code: string; label: string; unit: string; patient_count: number }>;
}

export type AnalyticsCohortScope = "all" | "diabetes_metformin" | "qualifying_hba1c";

export interface AnalyticsBucket extends SuppressionValue {
  label: string;
  code?: string;
}

export interface PopulationAnalyticsResponse {
  cohort: AnalyticsCohortScope;
  generated_at: string;
  date_shift_enabled: boolean;
  individual_records_exposed: boolean;
  suppression_threshold: number;
  summary: {
    total_patients: SuppressionValue;
    hba1c_tested_patients: SuppressionValue;
    avg_distinct_drugs: number | null;
    avg_conditions: number | null;
    avg_hba1c_pct: number | null;
  };
  demographics: {
    gender: AnalyticsBucket[];
    vital_status: AnalyticsBucket[];
    age_bands: AnalyticsBucket[];
    race: AnalyticsBucket[];
    ethnicity: AnalyticsBucket[];
    marital: AnalyticsBucket[];
  };
  clinical: {
    hba1c_bands: AnalyticsBucket[];
    polypharmacy: AnalyticsBucket[];
    top_conditions: AnalyticsBucket[];
    top_medications: AnalyticsBucket[];
  };
}
