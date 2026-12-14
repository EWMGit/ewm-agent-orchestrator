ALTER TABLE commercial_discovery ADD COLUMN pages jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN reserve jsonb NOT NULL DEFAULT '[]', ADD COLUMN misses int NOT NULL DEFAULT 0;
UPDATE commercial_discovery SET next_run=now(),cursor_no=0;
ALTER TABLE commercial_cases ADD COLUMN study text, ADD COLUMN study_attempts int NOT NULL DEFAULT 0;
CREATE INDEX commercial_company_history ON commercial_cases(lower(company));
