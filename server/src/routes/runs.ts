import { Router } from 'express';
import { getPool } from '../db/pool.js';

export const runsRouter = Router();

runsRouter.get('/', async (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 40) || 40));
  const db = getPool();
  const result = await db.query(
    `
    SELECT r.*, a.name AS agent_name, a.cycle_order, m.name AS mission_name
    FROM agent_runs r
    LEFT JOIN agents a ON a.id = r.agent_id
    LEFT JOIN missions m ON m.id = r.mission_id
    ORDER BY r.started_at DESC
    LIMIT $1
    `,
    [limit]
  );
  res.json({ runs: result.rows });
});
