ALTER TABLE commercial_cases ADD COLUMN lineage uuid NOT NULL DEFAULT gen_random_uuid();
CREATE INDEX commercial_lineage ON commercial_cases(lineage,created DESC);
CREATE INDEX commercial_case_dates ON commercial_cases(created);
CREATE TABLE sales_outcomes (
 lineage uuid NOT NULL, revision integer NOT NULL CHECK(revision>0), case_id uuid NOT NULL REFERENCES commercial_cases(id),
 stage text NOT NULL CHECK(stage IN ('qualified','contacted','meeting','offer','won','lost','reset')),
 amount numeric(14,2) CHECK(amount>=0), reason text NOT NULL, actor text NOT NULL, recorded timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(lineage,revision)
);
CREATE VIEW sales_latest AS SELECT DISTINCT ON(lineage) * FROM sales_outcomes ORDER BY lineage,revision DESC;
CREATE TABLE sales_reports(id bigserial PRIMARY KEY, created timestamptz NOT NULL DEFAULT now(), summary jsonb NOT NULL);
UPDATE sales_checks SET next_run=now() WHERE name='Strategia';
