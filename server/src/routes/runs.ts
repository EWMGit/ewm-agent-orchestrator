import { Router } from 'express';
import { getPool } from '../db/pool.js';

export const runsRouter = Router();

runsRouter.get('/', async (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 40) || 40));
  const db = getPool();
  const result = await db.query(
    `
    SELECT * FROM (
      SELECT r.id, r.trigger_type, r.target_label, r.status, r.model_used,
             r.prompt_tokens, r.output_tokens, r.prefill_ms, r.eval_ms,
             r.tokens_per_sec, r.tool_calls_count, r.findings_created,
             r.error_message, r.started_at, r.finished_at,
             a.name AS agent_name, a.cycle_order, m.name AS mission_name
      FROM agent_runs r
      LEFT JOIN agents a ON a.id = r.agent_id
      LEFT JOIN missions m ON m.id = r.mission_id
      UNION ALL
      SELECT c.id, c.trigger_type, c.target_label, c.status, c.model_used,
             c.prompt_tokens, c.output_tokens, c.prefill_ms, c.eval_ms,
             c.tokens_per_sec, c.tool_calls_count, c.findings_created,
             c.error_message, c.started_at, c.finished_at,
             c.agent_name, c.cycle_order, c.mission_name
      FROM commercial_runs c
    ) combined
    ORDER BY combined.started_at DESC
    LIMIT $1
    `,
    [limit]
  );
  res.json({ runs: result.rows });
});
