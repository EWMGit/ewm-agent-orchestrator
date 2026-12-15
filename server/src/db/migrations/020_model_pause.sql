ALTER TABLE system_settings ADD COLUMN resume_at timestamptz;
ALTER TABLE system_settings ADD COLUMN lm_priority boolean NOT NULL DEFAULT true;
