-- Migration 002: Vero AI Orchestrator (Planner strategico, Direttive utente, Coda Task dinamici con Brief mirati)

ALTER TABLE agents
  ADD COLUMN IF NOT EXISTS is_orchestrator BOOLEAN NOT NULL DEFAULT FALSE;

-- Direttive in linguaggio naturale date dall'utente all'AI Orchestrator
CREATE TABLE IF NOT EXISTS orchestrator_directives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id UUID NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  directive_text TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'high',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_directives_mission_active
  ON orchestrator_directives(mission_id, active, created_at DESC);

-- Piani strategici generati dall'AI Orchestrator (memoria continua tra cicli)
CREATE TABLE IF NOT EXISTS orchestrator_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id UUID NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  strategic_summary TEXT NOT NULL,
  focus_areas_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  tasks_created INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plans_mission_created
  ON orchestrator_plans(mission_id, created_at DESC);

-- Coda dinamica dei task decisi dall'AI Orchestrator con brief specifico per ogni subagente
CREATE TABLE IF NOT EXISTS orchestrator_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id UUID NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES orchestrator_plans(id) ON DELETE SET NULL,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  work_unit_id UUID REFERENCES work_units(id) ON DELETE SET NULL,
  parent_finding_id UUID REFERENCES findings(id) ON DELETE SET NULL,
  priority INTEGER NOT NULL DEFAULT 50 CHECK (priority >= 1 AND priority <= 100),
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  result_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_tasks_queue
  ON orchestrator_tasks(mission_id, status, priority DESC, created_at ASC);
