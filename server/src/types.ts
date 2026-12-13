export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type VerifierStatus = 'pending' | 'verified' | 'rejected' | 'skipped';
export type TriageStatus = 'new' | 'confirmed' | 'false_positive' | 'resolved' | 'ignored';
export type TriggerType = 'commit' | 'sweep' | 'manual';
export type RunStatus = 'running' | 'completed' | 'failed' | 'aborted';

export interface SystemSettings {
  id: number;
  paused: boolean;
  day_start_hour: number;
  day_end_hour: number;
  day_threads: number;
  night_threads: number;
  day_model: string;
  night_model: string;
  num_ctx: number;
  day_cooldown_sec: number;
  night_cooldown_sec: number;
  day_max_load: number;
  night_max_load: number;
  min_free_ram_gb: number;
  /** Sotto questa gravita il finding non passa dal Verificatore (verifier_status = 'skipped'). */
  verify_min_severity: Severity;
  /** Sotto questa gravita il finding non viene salvato. */
  store_min_severity: Severity;
  /** Dopo quanti giorni un agente rianalizza un'unita il cui codice non e cambiato (0 = mai). */
  rescan_unchanged_days: number;
  updated_at: string;
}

export interface GitCodebaseMissionConfig {
  repo_url: string;
  branch: string;
  local_path?: string;
  exclude_globs?: string[];
  /** Applica anche le esclusioni di default (docs/, _demo*, ios/android, JSON di dati). Default true. */
  use_default_excludes?: boolean;
  max_pack_chars?: number;
  /** Compressione del codice nel Context Pack e in read_lines (default true). */
  compress_code?: boolean;
}

export interface Mission {
  id: string;
  name: string;
  description: string;
  adapter_type: string;
  config_json: GitCodebaseMissionConfig & Record<string, unknown>;
  enabled: boolean;
  last_cursor: string | null;
  created_at: string;
  updated_at: string;
}

export interface Agent {
  id: string;
  mission_id: string;
  name: string;
  slug: string;
  role: string;
  system_prompt: string;
  model_override: string | null;
  use_thinking: boolean;
  cycle_order: number;
  is_verifier: boolean;
  is_orchestrator: boolean;
  enabled: boolean;
  allowed_tools: string[];
  max_tool_steps: number;
  max_output_tokens: number;
  created_at: string;
  updated_at: string;
}

export interface OrchestratorDirective {
  id: string;
  mission_id: string;
  directive_text: string;
  priority: 'high' | 'normal';
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface OrchestratorPlan {
  id: string;
  mission_id: string;
  run_id: string | null;
  strategic_summary: string;
  focus_areas_json: string[];
  tasks_created: number;
  created_at: string;
}

export interface OrchestratorTask {
  id: string;
  mission_id: string;
  plan_id: string | null;
  agent_id: string;
  work_unit_id: string | null;
  parent_finding_id: string | null;
  priority: number;
  title: string;
  brief: string;
  rationale: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  result_summary: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface WorkUnit {
  id: string;
  mission_id: string;
  unit_key: string;
  unit_type: 'slice' | 'worker' | 'commit_diff' | 'custom';
  title: string;
  content_hash: string;
  metadata_json: Record<string, unknown>;
  last_agent_order: number;
  /** TIMESTAMPTZ: node-postgres restituisce un oggetto Date, non una stringa. */
  last_analyzed_at: Date | string | null;
  /** slug agente -> ISO timestamp dell'ultima analisi del contenuto attuale (azzerato quando cambia l'hash). */
  analyzed_by?: Record<string, string> | null;
  created_at: string;
  updated_at: string;
}

export interface AgentRun {
  id: string;
  mission_id: string;
  agent_id: string;
  work_unit_id: string | null;
  trigger_type: TriggerType;
  target_label: string;
  status: RunStatus;
  model_used: string;
  prompt_tokens: number;
  output_tokens: number;
  prefill_ms: number;
  eval_ms: number;
  tokens_per_sec: number;
  tool_calls_count: number;
  findings_created: number;
  logs_json: Array<{ ts: string; level: 'info' | 'warn' | 'error'; msg: string }>;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface CodeEvidence {
  kind: 'code';
  file_path: string;
  line_start?: number;
  line_end?: number;
  symbol?: string;
  snippet?: string;
}

export interface GenericEvidence {
  kind: string;
  [key: string]: unknown;
}

export type FindingEvidence = CodeEvidence | GenericEvidence;

export interface Finding {
  id: string;
  mission_id: string;
  run_id: string | null;
  agent_id: string | null;
  work_unit_id: string | null;
  fingerprint: string;
  category: string;
  severity: Severity;
  confidence: number;
  title: string;
  description: string;
  target_ref: string;
  evidence_json: FindingEvidence;
  suggested_fix: string | null;
  verifier_status: VerifierStatus;
  verifier_notes: string | null;
  triage_status: TriageStatus;
  occurrences_count: number;
  first_seen_at: string;
  last_seen_at: string;
  updated_at: string;
}

export interface ResourceSnapshot {
  timestamp: string;
  profile: 'day' | 'night';
  activeThreads: number;
  activeModel: string;
  numCtx: number;
  cooldownSec: number;
  maxLoad: number;
  minFreeRamGb: number;
  hostLoad1m: number;
  hostLoad5m: number;
  hostTotalRamGb: number;
  hostAvailableRamGb: number;
  hostUsedRamGb: number;
  cpuCores: number;
  canRun: boolean;
  throttleReason: string | null;
}

export interface OrchestratorStatus {
  state: 'idle' | 'running' | 'paused' | 'throttled' | 'cooldown' | 'error';
  paused: boolean;
  currentRunId: string | null;
  currentMissionName: string | null;
  currentAgentName: string | null;
  currentUnitTitle: string | null;
  lastActivity: string;
  lastError: string | null;
  resources: ResourceSnapshot;
}

export interface LiveEvent {
  type: 'status' | 'log' | 'run_update' | 'finding_created' | 'finding_verified' | 'plan_created' | 'task_update';
  ts: string;
  payload: unknown;
}
