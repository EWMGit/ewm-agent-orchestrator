-- EWM Agent Orchestrator — Initial Schema (v2, generic SourceAdapter + WorkUnits + Semantic Deduplication)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Tabella tracking migrations
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Utenti Dashboard Web
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Impostazioni globali Orchestrator e cap risorse Giorno/Notte (singleton id=1)
CREATE TABLE IF NOT EXISTS system_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  paused BOOLEAN NOT NULL DEFAULT TRUE,
  day_start_hour INTEGER NOT NULL DEFAULT 8 CHECK (day_start_hour >= 0 AND day_start_hour <= 23),
  day_end_hour INTEGER NOT NULL DEFAULT 20 CHECK (day_end_hour >= 0 AND day_end_hour <= 23),
  day_threads INTEGER NOT NULL DEFAULT 2 CHECK (day_threads >= 1 AND day_threads <= 8),
  night_threads INTEGER NOT NULL DEFAULT 4 CHECK (night_threads >= 1 AND night_threads <= 8),
  day_model TEXT NOT NULL DEFAULT 'gemma4:26b',
  night_model TEXT NOT NULL DEFAULT 'gemma4:26b',
  num_ctx INTEGER NOT NULL DEFAULT 16384 CHECK (num_ctx >= 4096 AND num_ctx <= 65536),
  day_cooldown_sec INTEGER NOT NULL DEFAULT 20 CHECK (day_cooldown_sec >= 0 AND day_cooldown_sec <= 3600),
  night_cooldown_sec INTEGER NOT NULL DEFAULT 3 CHECK (night_cooldown_sec >= 0 AND night_cooldown_sec <= 3600),
  day_max_load DOUBLE PRECISION NOT NULL DEFAULT 3.5,
  night_max_load DOUBLE PRECISION NOT NULL DEFAULT 5.5,
  min_free_ram_gb DOUBLE PRECISION NOT NULL DEFAULT 16.0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Missioni configurabili (codebase git oggi; documenti/http/sql domani)
CREATE TABLE IF NOT EXISTS missions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  adapter_type TEXT NOT NULL DEFAULT 'git_codebase',
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_cursor TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Subagenti associati a una missione (ciclo ordinato 1..N)
CREATE TABLE IF NOT EXISTS agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id UUID NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  role TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  model_override TEXT,
  use_thinking BOOLEAN NOT NULL DEFAULT FALSE,
  cycle_order INTEGER NOT NULL DEFAULT 1,
  is_verifier BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  allowed_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_tool_steps INTEGER NOT NULL DEFAULT 4 CHECK (max_tool_steps >= 0 AND max_tool_steps <= 12),
  max_output_tokens INTEGER NOT NULL DEFAULT 2048 CHECK (max_output_tokens >= 256 AND max_output_tokens <= 8192),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (mission_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_agents_mission_order ON agents(mission_id, cycle_order);

-- Unita di lavoro generiche (Vertical Slice, Worker, Commit Diff, ecc.) con memoria copertura
CREATE TABLE IF NOT EXISTS work_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id UUID NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  unit_key TEXT NOT NULL,
  unit_type TEXT NOT NULL DEFAULT 'slice',
  title TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_agent_order INTEGER NOT NULL DEFAULT 0,
  last_analyzed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (mission_id, unit_key)
);

CREATE INDEX IF NOT EXISTS idx_work_units_mission_sweep ON work_units(mission_id, last_agent_order, last_analyzed_at NULLS FIRST);

-- Storico esecuzioni con telemetria reale (prefill_ms, eval_ms, tok/s)
CREATE TABLE IF NOT EXISTS agent_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id UUID NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  work_unit_id UUID REFERENCES work_units(id) ON DELETE SET NULL,
  trigger_type TEXT NOT NULL DEFAULT 'sweep',
  target_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running',
  model_used TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  prefill_ms INTEGER NOT NULL DEFAULT 0,
  eval_ms INTEGER NOT NULL DEFAULT 0,
  tokens_per_sec DOUBLE PRECISION NOT NULL DEFAULT 0,
  tool_calls_count INTEGER NOT NULL DEFAULT 0,
  findings_created INTEGER NOT NULL DEFAULT 0,
  logs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_started ON agent_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_status ON agent_runs(status);

-- Finding generici con fingerprint semantico anti-duplicato e flusso Verificatore + Triage
CREATE TABLE IF NOT EXISTS findings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id UUID NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  agent_id UUID REFERENCES agents(id) ON DELETE SET NULL,
  work_unit_id UUID REFERENCES work_units(id) ON DELETE SET NULL,
  fingerprint TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium',
  confidence INTEGER NOT NULL DEFAULT 70 CHECK (confidence >= 0 AND confidence <= 100),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  target_ref TEXT NOT NULL DEFAULT '',
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  suggested_fix TEXT,
  verifier_status TEXT NOT NULL DEFAULT 'pending',
  verifier_notes TEXT,
  triage_status TEXT NOT NULL DEFAULT 'new',
  occurrences_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (mission_id, fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_findings_filter ON findings(mission_id, verifier_status, triage_status, severity);
CREATE INDEX IF NOT EXISTS idx_findings_updated ON findings(updated_at DESC);
