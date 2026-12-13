-- Migration 006: copertura per agente delle work unit e rianalisi delle unita invariate
-- Dati del 11-12/12/2026: 347 unita x 4 agenti a ~8 minuti per run = circa 190 ore di CPU per un giro
-- completo, poi ripetuto all'infinito anche sul codice invariato. Ora ogni agente analizza il contenuto
-- attuale di un'unita una volta sola e lo rianalizza solo dopo rescan_unchanged_days giorni (0 = mai).

ALTER TABLE work_units
  ADD COLUMN IF NOT EXISTS analyzed_by JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS rescan_unchanged_days INTEGER NOT NULL DEFAULT 30
    CHECK (rescan_unchanged_days >= 0 AND rescan_unchanged_days <= 365);
