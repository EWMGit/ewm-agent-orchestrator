import {getCapacity} from './capacity.js';
import os from 'node:os';
import type { PoolClient } from 'pg';
import { z } from 'zod';
export const resultInputs = [
  z
    .object({
      action: z.literal('results'),
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
    })
    .strict(),
  z
    .object({
      action: z.literal('outcome'),
      id: z.string().uuid(),
      revision: z.number().int().nonnegative(),
      stage: z.enum(['qualified', 'contacted', 'meeting', 'offer', 'won', 'lost', 'reset']),
      amount: z.number().finite().min(0).max(99999999999).nullable(),
      reason: z.string().trim().min(3).max(350),
    })
    .strict(),
] as const;
export async function recordOutcome(db: PoolClient, p: z.output<(typeof resultInputs)[1]>, actor: string) {
  const key = (await db.query('SELECT lineage FROM commercial_cases WHERE id=$1 AND step=5', [p.id])).rows[0];
  if (!key) return false;
  const res = await db.query(
    `INSERT INTO sales_outcomes(lineage,revision,case_id,stage,amount,reason,actor)
 SELECT $1,$2::int+1,$3,$4,$5,$6,$7 WHERE (SELECT coalesce(max(revision),0) FROM sales_outcomes WHERE lineage=$1)=$2 ON CONFLICT DO NOTHING`,
    [key.lineage, p.revision, p.id, p.stage, p.stage === 'reset' ? null : p.amount, p.reason, actor],
  );
  return !!res.rowCount;
}
const source =
  "CASE WHEN notice IS NOT NULL THEN 'Gare TED' WHEN award LIKE 'ANAC-%' THEN 'ANAC' WHEN award IS NOT NULL THEN 'Aggiudicazioni TED' WHEN discovered_lei IS NOT NULL THEN 'GLEIF' ELSE 'Altre pratiche' END";
export async function results(db: PoolClient, days: number) {
  const rows = async (sql: string) => (await db.query(sql, [days])).rows;
  const periods =
    await rows(`WITH cases AS (SELECT *,created>=now()-$1::int*interval '1 day' AS recent FROM commercial_cases WHERE created>=now()-2*$1::int*interval '1 day')
 SELECT recent,count(*)::int AS total,count(distinct lower(trim(company)))::int AS companies,count(*) FILTER(WHERE step=5)::int AS finished,count(*) FILTER(WHERE step=5 AND assessment IS NOT NULL AND jsonb_array_length(assessment->'issues')=0)::int AS clean,count(*) FILTER(WHERE step=5 AND jsonb_array_length(assessment->'issues')>0)::int AS flagged,count(distinct notice) FILTER(WHERE step=5)::int AS tenders FROM cases GROUP BY recent`);
  const sources = await rows(
    `SELECT ${source} AS source,count(*)::int AS total,count(*) FILTER(WHERE step=5)::int AS finished,count(*) FILTER(WHERE step=5 AND jsonb_array_length(assessment->'issues')=0)::int AS clean FROM commercial_cases WHERE created>=now()-$1::int*interval '1 day' GROUP BY 1 ORDER BY total DESC`,
  );
  const issues = await rows(
    `SELECT issue,count(*)::int AS n FROM commercial_cases CROSS JOIN LATERAL jsonb_array_elements_text(assessment->'issues') issue WHERE created>=now()-$1::int*interval '1 day' GROUP BY 1 ORDER BY n DESC,issue LIMIT 5`,
  );
  const runs = await rows(
    `SELECT agent_name AS role,count(*)::int AS n,count(*) FILTER(WHERE status='failed')::int AS failed,round((percentile_cont(.5) WITHIN GROUP (ORDER BY extract(epoch from finished_at-started_at)))::numeric,1)::float AS median,round((percentile_cont(.95) WITHIN GROUP (ORDER BY extract(epoch from finished_at-started_at)))::numeric,1)::float AS p95,round(avg(nullif(tokens_per_sec,0))::numeric,1)::float AS speed,sum(output_tokens)::float AS tokens FROM commercial_runs WHERE started_at>=now()-$1::int*interval '1 day' GROUP BY agent_name ORDER BY agent_name`,
  );
  const outcomes = await rows(
    `SELECT stage,count(*)::int AS n,count(amount)::int AS priced,sum(amount)::float AS value FROM sales_latest WHERE stage<>'reset' AND recorded>=now()-$1::int*interval '1 day' GROUP BY stage`,
  );
  const conversions = await rows(
    `SELECT ${source} AS source,count(*)::int AS closed,count(*) FILTER(WHERE stage='won')::int AS won FROM sales_latest o JOIN commercial_cases c ON c.id=o.case_id WHERE stage IN ('won','lost') AND recorded>=now()-$1::int*interval '1 day' GROUP BY 1 ORDER BY closed DESC`,
  );
  const losses = await rows(
    `SELECT reason,count(*)::int AS n FROM sales_latest WHERE stage='lost' AND recorded>=now()-$1::int*interval '1 day' GROUP BY reason ORDER BY n DESC,reason LIMIT 5`,
  );
  const quality = (
    await rows(
      `SELECT count(*) FILTER(WHERE status='approved')::int AS approved,count(*) FILTER(WHERE status='rejected')::int AS rejected FROM sales_actions WHERE reviewed>=now()-$1::int*interval '1 day'`,
    )
  )[0];
  const queue = (
    await db.query(
      `SELECT count(*) FILTER(WHERE step<5 AND attempts<3 AND due<=now())::int AS ready,count(*) FILTER(WHERE step<5 AND attempts>=3)::int AS stuck,(SELECT count(*)::int FROM sales_tasks WHERE state='queued') AS tasks,(SELECT count(*)::int FROM sales_tasks WHERE state='blocked') AS blocked,(SELECT count(*)::int FROM sales_actions WHERE NOT internal AND status='pending') AS pending,(SELECT max(finished_at) FROM commercial_runs) AS last_run FROM commercial_cases`,
    )
  ).rows[0];
  const count = (stage: string) => outcomes.find((x) => x.stage === stage)?.n ?? 0;
  const closed = count('won') + count('lost');
  const suggestions: string[] = [];
  if (queue.stuck + queue.blocked)
    suggestions.push(
      'Verificare le pratiche e gli incarichi bloccati per errori prima di aumentare la coda.',
    );
  if (issues.length)
    suggestions.push(
      'Controllare un campione delle ' +
        issues[0].n +
        ' pratiche con il rilievo più frequente «' +
        issues[0].issue +
        '». Documentare la correzione prima di ripetere la verifica.',
    );
  const slow = runs.filter((r) => r.n >= 10).sort((a, b) => b.p95 - a.p95)[0];
  if (slow && slow.p95 >= 60)
    suggestions.push(
      'Misurare separatamente attesa delle fonti e inferenza per ' +
        slow.role +
        ' prima di cambiare modello. Il 95° percentile è ' +
        slow.p95 +
        ' s.',
    );
  if (closed < 10)
    suggestions.push(
      'Solo ' +
        closed +
        ' trattative chiuse registrate. Raccogliere altri esiti prima di cambiare i criteri di selezione.',
    );
  else if (losses.length)
    suggestions.push(
      'Riesaminare le perdite più frequenti con Direzione e verificare se le domande di qualificazione le anticipano.',
    );
  const comparable = conversions
    .filter((x) => x.closed >= 10)
    .sort((a, b) => b.won / b.closed - a.won / a.closed);
  if (comparable.length >= 2) {
    const first = comparable[0],
      last = comparable.at(-1)!;
    if (first.won / first.closed - last.won / last.closed >= 0.15)
      suggestions.push(
        'Confrontare ' +
          first.source +
          ' (' +
          first.won +
          '/' +
          first.closed +
          ' vinte) e ' +
          last.source +
          ' (' +
          last.won +
          '/' +
          last.closed +
          '). Provare lo stesso criterio di qualificazione su un piccolo campione prima di spostare risorse.',
      );
  }
  const baseline = periods.find((p) => !p.recent),
    current = periods.find((p) => p.recent);
  if (
    baseline && current && baseline.clean + baseline.flagged >= 10 &&
    current.clean + current.flagged >= 10 &&
    baseline.clean / (baseline.clean + baseline.flagged) - current.clean / (current.clean + current.flagged) >= 0.1
  )
    suggestions.push(
      'La quota di pratiche senza rilievi è scesa di almeno 10 punti. Confrontare le fonti e i requisiti mancanti nei due periodi.',
    );
  if (!suggestions.length)
    suggestions.push('Confrontare le trattative vinte e perse prima di proporre un nuovo criterio.');
  const comparison = (await db.query(`SELECT sample, count(*)::int AS total,
    sum(step)::int AS passes, max(updated) AS last_attempt,
    count(*) FILTER(WHERE attempts BETWEEN 1 AND 2)::int AS retrying,
    count(*) FILTER(WHERE step=5)::int AS completed,
    count(*) FILTER(WHERE attempts>=3)::int AS failed,
    count(*) FILTER(WHERE step=5 AND assessment->'issues'='[]'::jsonb)::int AS clean,
    count(*) FILTER(WHERE step=5 AND assessment->'issues'<>'[]'::jsonb)::int AS flagged,
    round(avg(duration_ms) FILTER(WHERE step=5)/1000,1)::float AS mean_seconds
    FROM sales_replay GROUP BY sample ORDER BY sample DESC`)).rows;
  return {
    capacity:getCapacity(),
    modelTests:(await db.query(`SELECT model,suite,count(*)::int AS runs,
      sum(points)::int AS points,sum(total)::int AS total,sum(extra)::int AS misplaced,
      count(*) FILTER(WHERE failed)::int AS failed,
      round((percentile_cont(0.5) WITHIN GROUP (ORDER BY elapsed_ms) FILTER(WHERE NOT failed))::numeric/1000,1)::float AS median
      FROM sales_model_tests GROUP BY model,suite ORDER BY suite,model`)).rows,
    historicalReplay: comparison,
    replayReasons:(await db.query(`WITH paired AS (
      SELECT sample,case_id,original->'assessment'->'issues' AS previous,assessment->'issues' AS current_issues
      FROM sales_replay WHERE step=5
    ) SELECT sample,reason,count(*) FILTER(WHERE previous ? reason)::int AS before,
      count(*) FILTER(WHERE current_issues ? reason)::int AS after
      FROM paired CROSS JOIN LATERAL (
        SELECT jsonb_array_elements_text(previous) AS reason UNION SELECT jsonb_array_elements_text(current_issues)
      ) reasons GROUP BY sample,reason ORDER BY sample DESC,4 DESC,reason`)).rows,
    localModels: (await db.query(`SELECT model_used AS model, count(*)::int AS runs,
      round(avg(tokens_per_sec)::numeric,2)::float AS tokens_per_second,
      max(finished_at) AS last_seen FROM commercial_runs WHERE finished_at>now()-interval '7 days'
      AND status='completed' AND output_tokens>0 GROUP BY model_used ORDER BY max(finished_at) DESC LIMIT 10`)).rows,
    days,
    at: new Date(),
    current: current ?? null,
    previous: baseline ?? null,
    sources,
    issues,
    runs,
    outcomes,
    losses,
    conversions,
    quality,
    queue,
    conversion: closed ? Math.round((count('won') * 1000) / closed) / 10 : null,
    suggestions,
    host: {
      cores: os.availableParallelism(),
      load: Math.round(os.loadavg()[0] * 100) / 100,
      total: Math.round(os.totalmem() / 1048576),
      free: Math.round(os.freemem() / 1048576),
      rss: Math.round(process.memoryUsage().rss / 1048576),
    },
  };
}
