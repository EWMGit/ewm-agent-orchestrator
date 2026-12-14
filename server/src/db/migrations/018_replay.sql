-- Isolated comparison on a frozen cohort. No updates to the operational cases.
CREATE TABLE sales_replay (
 case_id uuid PRIMARY KEY,
 sample text NOT NULL CHECK(sample IN ('review','control')),
 original jsonb NOT NULL,
 step integer NOT NULL DEFAULT 0 CHECK(step BETWEEN 0 AND 5),
 notes jsonb NOT NULL DEFAULT '[]',
 assessment jsonb,
 attempts integer NOT NULL DEFAULT 0,
 due timestamptz NOT NULL DEFAULT now(),
 updated timestamptz,
 model text,
 duration_ms integer NOT NULL DEFAULT 0
);
WITH cohort AS (
 SELECT c.*, jsonb_array_length(assessment->'issues')>0 AS flagged
 FROM commercial_cases c
 WHERE step=5 AND created >= '2026-11-14 22:41:22+00'
 AND assessment->>'checked' IS NOT NULL
 AND (assessment->>'checked')::timestamptz <= '2026-12-14 22:41:22+00'
), matched AS (
 SELECT count(*) FILTER(WHERE flagged)=90 AND
 md5(string_agg(left(id::text,8),'' ORDER BY id) FILTER(WHERE flagged))='359ccecd2ca6b030e26ed9e1b868ac56' AS ok,
 count(*) FILTER(WHERE NOT flagged)=10 AS controls
 FROM cohort
)
INSERT INTO sales_replay(case_id,sample,original)
SELECT id,CASE WHEN flagged THEN 'review' ELSE 'control' END,
 jsonb_build_object('company',company,'notice',notice,'award',award,'sources',sources,
 'evidence',evidence,'crm',split_part(notes->>3,chr(10),1),
 'deadline',context->>'termineTED','assessment',assessment)
FROM cohort CROSS JOIN matched WHERE ok AND (flagged OR controls);
