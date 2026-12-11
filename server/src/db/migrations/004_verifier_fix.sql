-- Migration 004: Fix Verificatore (evita esaurimento token da thinking+JSON e resetta i finding bloccati)

UPDATE agents
SET use_thinking = FALSE,
    max_tool_steps = 2,
    max_output_tokens = 1500,
    updated_at = NOW()
WHERE is_verifier = TRUE;

-- Rimette in coda di verifica i finding rimasti pending per il vecchio bug thinking+JSON
UPDATE findings
SET verify_attempts = 0,
    verifier_notes = NULL,
    updated_at = NOW()
WHERE verifier_status = 'pending'
  AND verify_attempts >= 3;
