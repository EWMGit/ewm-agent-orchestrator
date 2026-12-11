-- Migration 003: Hardening anti-livelock Verificatore & output budget AI Orchestrator

ALTER TABLE findings
  ADD COLUMN IF NOT EXISTS verify_attempts INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_findings_pending_attempts
  ON findings(mission_id, verifier_status, verify_attempts, first_seen_at);

-- Aumenta il budget di output dell'AI Orchestrator da 1800 a 3072 token per evitare troncamenti JSON
UPDATE agents
SET max_output_tokens = 3072,
    updated_at = NOW()
WHERE is_orchestrator = TRUE AND max_output_tokens < 3072;
