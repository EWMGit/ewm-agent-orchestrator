-- Only reclassify pending machine suggestions created in the original review
-- transaction. Keep the text, original status and audit history intact.
ALTER TABLE sales_actions ADD COLUMN internal boolean NOT NULL DEFAULT false;
UPDATE sales_actions a SET internal=true FROM commercial_cases c
WHERE a.case_id=c.id AND a.status='pending' AND a.channel='task' AND a.recipient=c.company
 AND a.body=left(replace(regexp_replace(c.notes->>3,E'^[^\n]*\n',''), E'\n',' '),500)
 AND EXISTS (SELECT 1 FROM sales_events e WHERE e.case_id=c.id AND e.created=a.created
             AND e.actor='Direzione' AND e.action='Riesame')
 AND NOT EXISTS (SELECT 1 FROM sales_events e WHERE e.case_id=c.id AND e.created=a.created AND e.action='propose');

-- The company key is a label, never a CRM primary key. Keep every notice distinct.
CREATE TABLE sales_upkeep (
  id bigserial PRIMARY KEY, label text NOT NULL, company text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('document','lei','crm')), ref text NOT NULL DEFAULT '',
  case_id uuid NOT NULL REFERENCES commercial_cases(id), version text NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','confirmed','hint','gap','unavailable')),
  attempts integer NOT NULL DEFAULT 0, due timestamptz DEFAULT now(), checked timestamptz,
  summary text, source text, citation text, active boolean NOT NULL DEFAULT true,
  UNIQUE(label,kind,ref)
);
CREATE INDEX upkeep_due ON sales_upkeep(due) WHERE active;
CREATE TABLE sales_upkeep_changes (
  id bigserial PRIMARY KEY, work_id bigint NOT NULL REFERENCES sales_upkeep(id),
  state text NOT NULL, summary text NOT NULL, source text, citation text, recorded timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX upkeep_history ON sales_upkeep_changes(work_id,recorded DESC);
CREATE TABLE sales_document_cache (
  code text PRIMARY KEY, version text NOT NULL, excerpt text NOT NULL, checked timestamptz NOT NULL DEFAULT now(), hits integer NOT NULL DEFAULT 0
);
ALTER TABLE commercial_discovery ADD COLUMN upkeep_due timestamptz NOT NULL DEFAULT now();

CREATE VIEW sales_upkeep_needed AS
WITH base AS (
 SELECT c.id,c.company,lower(trim(c.company)) AS label,c.created,c.notice,c.award,c.discovered_lei,
 n.deadline,n.buyer,n.title,n.description,a.title AS award_title,a.buyer AS authority,a.winners
 FROM commercial_cases c LEFT JOIN sales_notices n ON n.code=c.notice LEFT JOIN sales_awards a ON a.code=c.award
 WHERE c.step=5 AND c.decision IN ('blocked','review','monitor') AND trim(c.company)<>''
 AND c.company !~* '^(TPA|ORG|LOT)-[0-9]+$'
)
SELECT DISTINCT ON (label,kind,ref) label,company,id AS case_id,kind,ref,version FROM base
CROSS JOIN LATERAL (VALUES
 ('crm','', 'crm-v1'),
 ('lei','', coalesce(discovered_lei,'lei-v1')),
 ('document',coalesce(notice,award),md5(jsonb_build_array(deadline,buyer,title,description,award_title,authority,winners)::text))
) t(kind,ref,version)
WHERE ref IS NOT NULL AND (kind<>'lei' OR notice IS NULL)
ORDER BY label,kind,ref,created DESC,id;
INSERT INTO sales_upkeep(label,company,case_id,kind,ref,version)
 SELECT label,company,case_id,kind,ref,version FROM sales_upkeep_needed;

-- Preserve qualifying tender choices separately from the original research notes.
INSERT INTO sales_actions(case_id,channel,recipient,body)
 SELECT DISTINCT ON(c.notice) c.id,'gara',c.company,
 'TED '||c.notice||' · termine riportato '||n.deadline::text||'. Approfondire la partecipazione? Verificare lotti e rettifiche. '||left(n.title,220)
 FROM commercial_cases c JOIN sales_notices n ON n.code=c.notice
 JOIN sales_actions a ON a.case_id=c.id AND a.internal
 WHERE c.decision='review' AND c.assessment->'issues'='[]'::jsonb AND (c.assessment->>'score')::numeric>=65
 AND n.deadline>(now() AT TIME ZONE 'Europe/Rome')::date
 AND NOT EXISTS(SELECT 1 FROM sales_latest l WHERE l.lineage=c.lineage AND stage NOT IN ('reset','qualified'))
 ORDER BY c.notice,c.created DESC ON CONFLICT DO NOTHING;
