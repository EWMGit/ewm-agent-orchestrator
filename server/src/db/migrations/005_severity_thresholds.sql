-- Migration 005: soglie di gravita per salvataggio e verifica dei finding
-- I dati del 11-12/12/2026 mostrano che il Verificatore usa ~44% del tempo CPU e che il 51% dei finding e low/info
-- (44 dei 50 scartati erano low/info). Sotto verify_min_severity il finding va direttamente in triage
-- con verifier_status = 'skipped'; sotto store_min_severity non viene salvato.

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS verify_min_severity TEXT NOT NULL DEFAULT 'medium'
    CHECK (verify_min_severity IN ('critical', 'high', 'medium', 'low', 'info')),
  ADD COLUMN IF NOT EXISTS store_min_severity TEXT NOT NULL DEFAULT 'low'
    CHECK (store_min_severity IN ('critical', 'high', 'medium', 'low', 'info'));

-- I finding gia in coda sotto la nuova soglia escono dalla coda del Verificatore
UPDATE findings
SET verifier_status = 'skipped',
    verifier_notes = COALESCE(verifier_notes, 'Non verificato automaticamente: gravita sotto la soglia di verifica.'),
    updated_at = NOW()
WHERE verifier_status = 'pending'
  AND severity IN ('low', 'info');
