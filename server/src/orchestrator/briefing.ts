import type { Pool } from 'pg';
import { romeDate } from './romeDate.js';

// Count the entire queue, independently from the most recent 100 records in Office.
export async function briefing(db: Pool, at = new Date()) {
  const today = romeDate(at);
  const { rows } = await db.query(
    `WITH latest AS (
      SELECT DISTINCT ON (lineage) lineage, decision, step, assessment, attempts
      FROM commercial_cases ORDER BY lineage,created DESC,id DESC
    ), deadlines AS (
      SELECT code,buyer,title,deadline::text AS day
      FROM sales_notices WHERE deadline BETWEEN $1::date AND $1::date + 2
    )
    SELECT
      (SELECT count(*)::int FROM sales_upkeep_changes WHERE recorded>now()-interval '24 hours' AND state='confirmed') AS changes,
      (SELECT json_agg(r) FROM (SELECT sample,count(*)::int AS total,
        count(*) FILTER (WHERE step=5)::int AS done,
        count(*) FILTER (WHERE attempts>=3)::int AS failed,
        count(*) FILTER (WHERE step=5 AND assessment->'issues'='[]'::jsonb)::int AS clean
        FROM sales_replay GROUP BY sample ORDER BY sample DESC) r) AS replay,
      (SELECT count(*)::int FROM sales_actions a JOIN commercial_cases c ON c.id=a.case_id
        LEFT JOIN sales_notices n ON n.code=c.notice
        WHERE NOT a.internal AND a.status='pending' AND c.step=5 AND c.decision='review'
        AND (c.notice IS NULL OR n.deadline>$1::date)) AS pending,
      (SELECT count(*)::int FROM sales_crm_drafts WHERE archived IS NULL) AS drafts,
      (SELECT count(*)::int FROM deadlines) AS due,
      (SELECT count(*)::int FROM deadlines WHERE day=$1::date::text) AS urgent,
      (SELECT json_agg(v ORDER BY v.day,v.code) FROM
        (SELECT * FROM deadlines ORDER BY day,code LIMIT 5) v) AS notices,
      count(*) FILTER (WHERE decision='blocked' OR attempts>=3)::int AS blocked,
      count(*) FILTER (WHERE step=5 AND assessment IS NULL)::int AS missing,
      count(*) FILTER (WHERE step=5 AND decision='review' AND assessment IS NOT NULL)::int AS reviewed
    FROM latest`, [today]);
  return { ...rows[0], today, checked: at.toISOString(), notices: rows[0].notices ?? [] };
}
