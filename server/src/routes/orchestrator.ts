import { Router } from 'express';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { orchestratorEngine } from '../orchestrator/engine.js';

export const orchestratorRouter = Router();

orchestratorRouter.get('/overview', async (req, res) => {
  const missionId = typeof req.query.mission_id === 'string' ? req.query.mission_id : null;
  const db = getPool();

  let targetMissionId = missionId;
  if (!targetMissionId) {
    const mRes = await db.query<{ id: string }>('SELECT id FROM missions ORDER BY created_at ASC LIMIT 1');
    targetMissionId = mRes.rows[0]?.id ?? null;
  }

  if (!targetMissionId) {
    res.json({ directives: [], plans: [], tasks: [] });
    return;
  }

  const [directivesRes, plansRes, tasksRes] = await Promise.all([
    db.query(
      `SELECT * FROM orchestrator_directives WHERE mission_id = $1 ORDER BY active DESC, CASE WHEN priority = 'high' THEN 0 ELSE 1 END, created_at DESC`,
      [targetMissionId]
    ),
    db.query(
      `
      SELECT p.*, r.tokens_per_sec, r.prefill_ms, r.model_used
      FROM orchestrator_plans p
      LEFT JOIN agent_runs r ON r.id = p.run_id
      WHERE p.mission_id = $1
      ORDER BY p.created_at DESC
      LIMIT 12
      `,
      [targetMissionId]
    ),
    db.query(
      `
      SELECT t.*, a.name AS agent_name, a.slug AS agent_slug, a.cycle_order, w.title AS unit_title, w.unit_key
      FROM orchestrator_tasks t
      LEFT JOIN agents a ON a.id = t.agent_id
      LEFT JOIN work_units w ON w.id = t.work_unit_id
      WHERE t.mission_id = $1
      ORDER BY
        CASE t.status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END,
        CASE WHEN t.status = 'queued' THEN -t.priority ELSE 0 END,
        t.created_at DESC
      LIMIT 50
      `,
      [targetMissionId]
    ),
  ]);

  res.json({
    mission_id: targetMissionId,
    directives: directivesRes.rows,
    plans: plansRes.rows,
    tasks: tasksRes.rows,
  });
});

const createDirectiveSchema = z.object({
  mission_id: z.string().uuid(),
  directive_text: z.string().min(4).max(1500),
  priority: z.enum(['high', 'normal']).default('high'),
  replan_now: z.boolean().optional().default(false),
  cancel_pending_queue: z.boolean().optional().default(false),
});

orchestratorRouter.post('/directives', async (req, res) => {
  const parsed = createDirectiveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Direttiva non valida', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getPool();
  const inserted = await db.query(
    `
    INSERT INTO orchestrator_directives (mission_id, directive_text, priority, active)
    VALUES ($1, $2, $3, TRUE)
    RETURNING *
    `,
    [d.mission_id, d.directive_text.trim(), d.priority]
  );

  if (d.replan_now) {
    await orchestratorEngine.requestReplan(d.mission_id, d.cancel_pending_queue);
  }

  res.status(201).json({ directive: inserted.rows[0] });
});

const updateDirectiveSchema = z.object({
  directive_text: z.string().min(4).max(1500).optional(),
  priority: z.enum(['high', 'normal']).optional(),
  active: z.boolean().optional(),
});

orchestratorRouter.patch('/directives/:id', async (req, res) => {
  const parsed = updateDirectiveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Aggiornamento direttiva non valido' });
    return;
  }
  const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    res.status(400).json({ error: 'Nessun campo da aggiornare' });
    return;
  }

  const sets = entries.map(([k], i) => `${k} = $${i + 1}`);
  const values = entries.map(([, v]) => v);
  values.push(req.params.id);

  const db = getPool();
  const updated = await db.query(
    `UPDATE orchestrator_directives SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${values.length} RETURNING *`,
    values
  );
  if (updated.rows.length === 0) {
    res.status(404).json({ error: 'Direttiva non trovata' });
    return;
  }
  res.json({ directive: updated.rows[0] });
});

orchestratorRouter.delete('/directives/:id', async (req, res) => {
  const db = getPool();
  await db.query('DELETE FROM orchestrator_directives WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

const replanSchema = z.object({
  mission_id: z.string().uuid(),
  cancel_pending_queue: z.boolean().optional().default(true),
});

orchestratorRouter.post('/replan', async (req, res) => {
  const parsed = replanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parametri ripianificazione non validi' });
    return;
  }
  await orchestratorEngine.requestReplan(parsed.data.mission_id, parsed.data.cancel_pending_queue);
  res.json({ ok: true });
});

orchestratorRouter.delete('/tasks/:id', async (req, res) => {
  const db = getPool();
  await db.query(
    `UPDATE orchestrator_tasks SET status = 'cancelled', finished_at = NOW() WHERE id = $1 AND status = 'queued'`,
    [req.params.id]
  );
  res.json({ ok: true });
});
