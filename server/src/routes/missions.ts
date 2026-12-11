import { Router } from 'express';
import { z } from 'zod';
import { getPool, seedDefaultAgents } from '../db/pool.js';
import { orchestratorEngine } from '../orchestrator/engine.js';

export const missionsRouter = Router();

missionsRouter.get('/', async (_req, res) => {
  const db = getPool();
  const result = await db.query(
    `
    SELECT m.*,
      (SELECT COUNT(*)::int FROM agents a WHERE a.mission_id = m.id) AS agents_count,
      (SELECT COUNT(*)::int FROM work_units w WHERE w.mission_id = m.id) AS units_count,
      (SELECT COUNT(*)::int FROM findings f WHERE f.mission_id = m.id AND f.verifier_status = 'verified' AND f.triage_status IN ('new', 'confirmed')) AS open_findings_count
    FROM missions m
    ORDER BY m.created_at ASC
    `
  );
  res.json({ missions: result.rows });
});

const createMissionSchema = z.object({
  name: z.string().min(2).max(160),
  description: z.string().max(1000).optional().default(''),
  adapter_type: z.string().min(2).max(60).optional().default('git_codebase'),
  config_json: z.record(z.unknown()).default({}),
  enabled: z.boolean().optional().default(true),
  seed_default_agents: z.boolean().optional().default(true),
  enable_orchestrator: z.boolean().optional().default(false),
});

missionsRouter.post('/', async (req, res) => {
  const parsed = createMissionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dati missione non validi', details: parsed.error.flatten() });
    return;
  }

  const db = getPool();
  const d = parsed.data;
  const created = await db.query(
    `
    INSERT INTO missions (name, description, adapter_type, config_json, enabled)
    VALUES ($1, $2, $3, $4::jsonb, $5)
    RETURNING *
    `,
    [d.name, d.description, d.adapter_type, JSON.stringify(d.config_json), d.enabled]
  );

  const mission = created.rows[0];
  if (d.seed_default_agents) {
    await seedDefaultAgents(db, mission.id, d.enable_orchestrator);
  }
  res.status(201).json({ mission });
});

const updateMissionSchema = z.object({
  name: z.string().min(2).max(160).optional(),
  description: z.string().max(1000).optional(),
  config_json: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
});

missionsRouter.patch('/:id', async (req, res) => {
  const parsed = updateMissionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Aggiornamento missione non valido', details: parsed.error.flatten() });
    return;
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  let idx = 1;
  if (parsed.data.name !== undefined) {
    sets.push(`name = $${idx++}`);
    values.push(parsed.data.name);
  }
  if (parsed.data.description !== undefined) {
    sets.push(`description = $${idx++}`);
    values.push(parsed.data.description);
  }
  if (parsed.data.config_json !== undefined) {
    sets.push(`config_json = $${idx++}::jsonb`);
    values.push(JSON.stringify(parsed.data.config_json));
  }
  if (parsed.data.enabled !== undefined) {
    sets.push(`enabled = $${idx++}`);
    values.push(parsed.data.enabled);
  }

  if (sets.length === 0) {
    res.status(400).json({ error: 'Nessun campo da aggiornare' });
    return;
  }

  values.push(req.params.id);
  const db = getPool();
  const result = await db.query(
    `UPDATE missions SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${idx} RETURNING *`,
    values
  );
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Missione non trovata' });
    return;
  }
  res.json({ mission: result.rows[0] });
});

missionsRouter.delete('/:id', async (req, res) => {
  const db = getPool();
  const result = await db.query('DELETE FROM missions WHERE id = $1 RETURNING id', [req.params.id]);
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Missione non trovata' });
    return;
  }
  res.json({ ok: true });
});

missionsRouter.get('/:id/units', async (req, res) => {
  const db = getPool();
  const result = await db.query(
    `
    SELECT * FROM work_units
    WHERE mission_id = $1
    ORDER BY
      CASE WHEN unit_type = 'commit_diff' THEN 0 WHEN unit_type = 'worker' THEN 1 ELSE 2 END,
      last_analyzed_at DESC NULLS LAST,
      unit_key ASC
    LIMIT 200
    `,
    [req.params.id]
  );
  res.json({ units: result.rows });
});

missionsRouter.post('/:id/sync', async (req, res) => {
  try {
    const result = await orchestratorEngine.syncMissionNow(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
