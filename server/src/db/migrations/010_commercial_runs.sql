CREATE TABLE IF NOT EXISTS commercial_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_name TEXT NOT NULL,
  cycle_order INTEGER NOT NULL DEFAULT 1,
  mission_name TEXT NOT NULL DEFAULT 'Commerciale',
  trigger_type TEXT NOT NULL DEFAULT 'commercial',
  target_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'completed',
  model_used TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  prefill_ms INTEGER NOT NULL DEFAULT 0,
  eval_ms INTEGER NOT NULL DEFAULT 0,
  tokens_per_sec DOUBLE PRECISION NOT NULL DEFAULT 0,
  tool_calls_count INTEGER NOT NULL DEFAULT 0,
  findings_created INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_commercial_runs_started_at ON commercial_runs (started_at DESC);
