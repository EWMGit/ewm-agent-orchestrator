export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type VerifierStatus = 'pending' | 'verified' | 'rejected' | 'skipped';
export type TriageStatus = 'new' | 'confirmed' | 'false_positive' | 'resolved' | 'ignored';

export interface User {
  id: string;
  email: string;
  role: string;
  two_factor_enabled?: boolean;
}

export interface AuthSession {
  id: string;
  trusted: boolean;
  mfa_verified: boolean;
  device_name: string;
  ip: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  current: boolean;
}

export interface SecurityOverview {
  two_factor_enabled: boolean;
  recovery_codes_remaining: number;
  policy: {
    idle_minutes: number;
    max_hours: number;
    trusted_idle_days: number;
    trusted_max_days: number;
  };
  sessions: AuthSession[];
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

export interface OllamaHealth {
  reachable: boolean;
  models: Array<{
    name: string;
    size: number;
    details?: { parameter_size?: string; quantization_level?: string };
  }>;
  running: Array<{ name: string; size: number; expires_at: string }>;
  error?: string;
}

export interface LogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error';
  msg: string;
}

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
  verify_min_severity: Severity;
  store_min_severity: Severity;
  rescan_unchanged_days: number;
}

export interface Mission {
  id: string;
  name: string;
  description: string;
  adapter_type: string;
  config_json: {
    repo_url?: string;
    branch?: string;
    local_path?: string;
    max_pack_chars?: number;
    [key: string]: unknown;
  };
  enabled: boolean;
  last_cursor: string | null;
  agents_count?: number;
  units_count?: number;
  open_findings_count?: number;
  created_at: string;
}

export interface WorkUnit {
  id: string;
  mission_id: string;
  unit_key: string;
  unit_type: string;
  title: string;
  content_hash: string;
  last_agent_order: number;
  last_analyzed_at: string | null;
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
}

export interface OrchestratorDirective {
  id: string;
  mission_id: string;
  directive_text: string;
  priority: 'high' | 'normal';
  active: boolean;
  created_at: string;
}

export interface OrchestratorPlan {
  id: string;
  mission_id: string;
  run_id: string | null;
  strategic_summary: string;
  focus_areas_json: string[];
  tasks_created: number;
  tokens_per_sec?: number;
  prefill_ms?: number;
  model_used?: string;
  created_at: string;
}

export interface OrchestratorTask {
  id: string;
  mission_id: string;
  plan_id: string | null;
  agent_id: string;
  agent_name?: string;
  agent_slug?: string;
  cycle_order?: number;
  work_unit_id: string | null;
  unit_title?: string;
  unit_key?: string;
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

export interface ToolInfo {
  name: string;
  description: string;
  category: string;
}

export interface Finding {
  id: string;
  mission_id: string;
  mission_name?: string;
  agent_id: string | null;
  agent_name?: string;
  category: string;
  severity: Severity;
  confidence: number;
  title: string;
  description: string;
  target_ref: string;
  evidence_json: {
    kind?: string;
    file_path?: string;
    line_start?: number;
    line_end?: number;
    symbol?: string;
    snippet?: string;
    [key: string]: unknown;
  };
  suggested_fix: string | null;
  verifier_status: VerifierStatus;
  verifier_notes: string | null;
  triage_status: TriageStatus;
  occurrences_count: number;
  first_seen_at: string;
  last_seen_at: string;
}

export interface FindingStats {
  total: number;
  verified: number;
  pending: number;
  rejected: number;
  open_critical: number;
  open_high: number;
  confirmed: number;
  false_positive: number;
  resolved: number;
}

export interface AgentRun {
  id: string;
  mission_id: string;
  mission_name?: string;
  agent_id: string;
  agent_name?: string;
  cycle_order?: number;
  trigger_type: string;
  target_label: string;
  status: 'running' | 'completed' | 'failed' | 'aborted';
  model_used: string;
  prompt_tokens: number;
  output_tokens: number;
  prefill_ms: number;
  eval_ms: number;
  tokens_per_sec: number;
  tool_calls_count: number;
  findings_created: number;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
}
