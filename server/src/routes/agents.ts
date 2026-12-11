import { Router } from 'express';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { toolRegistry } from '../tools/registry.js';

export const agentsRouter = Router();

agentsRouter.get('/tools', (_req, res) => {
  res.json({ tools: toolRegistry.listAll() });
});

agentsRouter.get('/', async (req, res) => {
  const missionId = typeof req.query.mission_id === 'string' ? req.query.mission_id : null;
  const db = getPool();
  const result = missionId
    ? await db.query(
        'SELECT * FROM agents WHERE mission_id = $1 ORDER BY cycle_order ASC, created_at ASC',
        [missionId]
      )
    : await db.query('SELECT * FROM agents ORDER BY mission_id ASC, cycle_order ASC');

  res.json({ agents: result.rows });
});

const createAgentSchema = z.object({
  mission_id: z.string().uuid(),
  name: z.string().min(2).max(100),
  slug: z.string().min(2).max(60).regex(/^[a-z0-9_-]+$/),
  role: z.string().min(2).max(160),
  system_prompt: z.string().min(10),
  model_override: z.string().max(120).nullable().optional().default(null),
  use_thinking: z.boolean().optional().default(false),
  cycle_order: z.coerce.number().int().min(0).max(99).default(5),
  is_verifier: z.boolean().optional().default(false),
  is_orchestrator: z.boolean().optional().default(false),
  enabled: z.boolean().optional().default(true),
  allowed_tools: z.array(z.string()).default(['read_lines', 'search_code', 'get_table_schema']),
  max_tool_steps: z.coerce.number().int().min(0).max(12).default(3),
  max_output_tokens: z.coerce.number().int().min(256).max(8192).default(1800),
});

agentsRouter.post('/', async (req, res) => {
  const parsed = createAgentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dati agente non validi', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const db = getPool();
  const result = await db.query(
    `
    INSERT INTO agents (
      mission_id, name, slug, role, system_prompt, model_override,
      use_thinking, cycle_order, is_verifier, is_orchestrator, enabled, allowed_tools,
      max_tool_steps, max_output_tokens
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14)
    RETURNING *
    `,
    [
      d.mission_id,
      d.name,
      d.slug,
      d.role,
      d.system_prompt,
      d.model_override || null,
      d.use_thinking,
      d.cycle_order,
      d.is_verifier,
      d.is_orchestrator,
      d.enabled,
      JSON.stringify(d.allowed_tools),
      d.max_tool_steps,
      d.max_output_tokens,
    ]
  );
  res.status(201).json({ agent: result.rows[0] });
});

const updateAgentSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  role: z.string().min(2).max(160).optional(),
  system_prompt: z.string().min(10).optional(),
  model_override: z.string().max(120).nullable().optional(),
  use_thinking: z.boolean().optional(),
  cycle_order: z.coerce.number().int().min(0).max(99).optional(),
  is_verifier: z.boolean().optional(),
  is_orchestrator: z.boolean().optional(),
  enabled: z.boolean().optional(),
  allowed_tools: z.array(z.string()).optional(),
  max_tool_steps: z.coerce.number().int().min(0).max(12).optional(),
  max_output_tokens: z.coerce.number().int().min(256).max(8192).optional(),
});

agentsRouter.patch('/:id', async (req, res) => {
  const parsed = updateAgentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Aggiornamento agente non valido', details: parsed.error.flatten() });
    return;
  }

  const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    res.status(400).json({ error: 'Nessun campo da aggiornare' });
    return;
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  entries.forEach(([k, v], i) => {
    if (k === 'allowed_tools') {
      sets.push(`allowed_tools = $${i + 1}::jsonb`);
      values.push(JSON.stringify(v));
    } else if (k === 'model_override') {
      sets.push(`model_override = $${i + 1}`);
      values.push(v === '' ? null : v);
    } else {
      sets.push(`${k} = $${i + 1}`);
      values.push(v);
    }
  });

  values.push(req.params.id);
  const db = getPool();
  const result = await db.query(
    `UPDATE agents SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${values.length} RETURNING *`,
    values
  );

  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Agente non trovato' });
    return;
  }
  res.json({ agent: result.rows[0] });
});

agentsRouter.delete('/:id', async (req, res) => {
  const db = getPool();
  const result = await db.query('DELETE FROM agents WHERE id = $1 RETURNING id', [req.params.id]);
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Agente non trovato' });
    return;
  }
  res.json({ ok: true });
});
