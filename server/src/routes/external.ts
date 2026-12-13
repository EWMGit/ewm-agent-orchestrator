import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getConfig } from '../config.js';
import { getPool } from '../db/pool.js';
import { orchestratorEngine } from '../orchestrator/engine.js';

export const externalRouter = Router();

function requireExternalApiKey(req: Request, res: Response, next: NextFunction): void {
  const configuredKey = getConfig().EXTERNAL_API_KEY.trim();
  if (!configuredKey || configuredKey.length < 16) {
    res.status(503).json({
      error: 'External API non abilitata: imposta EXTERNAL_API_KEY (min 16 caratteri) su Coolify.',
    });
    return;
  }

  const authHeader = req.headers.authorization ?? '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim() ?? '';
  const a = Buffer.from(provided);
  const b = Buffer.from(configuredKey);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: 'API Key non valida' });
    return;
  }
  next();
}

async function resolveMissionId(explicitId?: string): Promise<string | null> {
  if (explicitId) return explicitId;
  const db = getPool();
  const res = await db.query<{ id: string }>(
    'SELECT id FROM missions WHERE enabled = TRUE ORDER BY created_at ASC LIMIT 1'
  );
  return res.rows[0]?.id ?? null;
}

/**
 * Schema OpenAPI 3.1.0 pronto da importare in ChatGPT Custom GPT -> Actions -> Import from URL
 * URL: https://agents.ecowastemanagement.it/api/external/openapi.json
 */
externalRouter.get('/openapi.json', (req, res) => {
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'agents.ecowastemanagement.it';
  const serverUrl = `${proto}://${host}`;

  res.json({
    openapi: '3.1.0',
    info: {
      title: 'EWM Agent Orchestrator External API',
      version: '1.0.0',
      description:
        'API compatta (lettura facilitata e scrittura controllata) per interagire con EWM Agent Orchestrator da ChatGPT Custom GPT.',
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
        },
      },
      schemas: {
        TriageStatus: {
          type: 'string',
          enum: ['new', 'confirmed', 'false_positive', 'resolved', 'ignored'],
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      '/api/external/summary': {
        get: {
          operationId: 'getOrchestratorSummary',
          summary: 'Fotografia compatta: stato server, statistiche bug, ultimo piano AI, direttive attive e top 10 bug aperti',
          responses: {
            '200': { description: 'Riepilogo compatto JSON' },
          },
        },
      },
      '/api/external/findings': {
        get: {
          operationId: 'listFindings',
          summary: 'Lista compatta di finding verificati (consumo token minimo)',
          parameters: [
            { name: 'severity', in: 'query', schema: { type: 'string', enum: ['all', 'critical', 'high', 'medium', 'low', 'info'] } },
            { name: 'category', in: 'query', schema: { type: 'string' } },
            { name: 'triage_status', in: 'query', schema: { type: 'string', enum: ['open', 'all', 'new', 'confirmed', 'resolved', 'false_positive', 'ignored'] } },
            { name: 'verifier_status', in: 'query', schema: { type: 'string', enum: ['verified', 'pending', 'rejected', 'all'] } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 25, maximum: 100 } },
          ],
          responses: {
            '200': { description: 'Elenco compatto dei finding' },
          },
        },
      },
      '/api/external/findings/{id}': {
        get: {
          operationId: 'getFindingDetail',
          summary: 'Dettaglio completo di un singolo finding (descrizione, snippet, fix suggerito, note verificatore)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
          responses: {
            '200': { description: 'Dettaglio finding' },
          },
        },
      },
      '/api/external/findings/{id}/triage': {
        patch: {
          operationId: 'updateFindingTriage',
          summary: 'Aggiorna lo stato di triage di un finding (confirmed, resolved, false_positive, ignored, new)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['triage_status'],
                  properties: {
                    triage_status: { $ref: '#/components/schemas/TriageStatus' },
                    notes: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Finding aggiornato' },
          },
        },
      },
      '/api/external/findings/triage-batch': {
        post: {
          operationId: 'batchUpdateFindingTriage',
          summary: 'Aggiorna lo stato di triage di piu finding in una sola chiamata (max 50 ID)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ids', 'triage_status'],
                  properties: {
                    ids: { type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 50 },
                    triage_status: { $ref: '#/components/schemas/TriageStatus' },
                    notes: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Esito aggiornamento batch' },
          },
        },
      },
      '/api/external/directives': {
        post: {
          operationId: 'createOrchestratorDirective',
          summary: 'Invia una nuova direttiva strategica in italiano all AI Orchestrator',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['directive_text'],
                  properties: {
                    directive_text: { type: 'string', description: 'Obiettivo o direttiva in italiano' },
                    priority: { type: 'string', enum: ['high', 'normal'], default: 'high' },
                    replan_now: { type: 'boolean', default: false },
                    cancel_pending_queue: { type: 'boolean', default: false },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Direttiva creata' },
          },
        },
      },
      '/api/external/replan': {
        post: {
          operationId: 'requestOrchestratorReplan',
          summary: 'Prenota una nuova pianificazione dell AI Orchestrator al termine del run corrente',
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    cancel_pending_queue: { type: 'boolean', default: true },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Ripianificazione prenotata' },
          },
        },
      },
      '/api/external/control/pause': {
        post: {
          operationId: 'pauseOrchestrator',
          summary: 'Mette in pausa immediata l Orchestrator (interrompe l inferenza LLM in corso)',
          responses: { '200': { description: 'Orchestrator in pausa' } },
        },
      },
      '/api/external/control/resume': {
        post: {
          operationId: 'resumeOrchestrator',
          summary: 'Riprende il ciclo H24 dell Orchestrator',
          responses: { '200': { description: 'Orchestrator attivo' } },
        },
      },
    },
  });
});

// Tutte le rotte operative richiedono Bearer EXTERNAL_API_KEY
externalRouter.use(requireExternalApiKey);

externalRouter.get('/summary', async (_req, res) => {
  const db = getPool();
  const [status, statsRes, planRes, directivesRes, topFindingsRes] = await Promise.all([
    orchestratorEngine.getStatus(),
    db.query(
      `
      SELECT
        COUNT(*) FILTER (WHERE verifier_status = 'verified' AND triage_status <> 'resolved')::int AS verified_open,
        COUNT(*) FILTER (WHERE verifier_status = 'verified' AND severity = 'critical' AND triage_status IN ('new', 'confirmed'))::int AS open_critical,
        COUNT(*) FILTER (WHERE verifier_status = 'verified' AND severity = 'high' AND triage_status IN ('new', 'confirmed'))::int AS open_high,
        COUNT(*) FILTER (WHERE verifier_status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE verifier_status = 'rejected')::int AS rejected,
        COUNT(*) FILTER (WHERE triage_status = 'resolved')::int AS resolved
      FROM findings
      `
    ),
    db.query(
      `SELECT strategic_summary, focus_areas_json, tasks_created, created_at FROM orchestrator_plans ORDER BY created_at DESC LIMIT 1`
    ),
    db.query(
      `SELECT id, priority, directive_text FROM orchestrator_directives WHERE active = TRUE ORDER BY created_at DESC LIMIT 8`
    ),
    db.query(
      `
      SELECT id, severity, category, title, target_ref, triage_status, confidence
      FROM findings
      WHERE verifier_status = 'verified' AND triage_status IN ('new', 'confirmed')
      ORDER BY
        CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 ELSE 5 END,
        last_seen_at DESC
      LIMIT 10
      `
    ),
  ]);

  res.json({
    orchestrator: {
      state: status.state,
      paused: status.paused,
      current_agent: status.currentAgentName,
      current_unit: status.currentUnitTitle,
      profile: status.resources.profile,
      active_model: status.resources.activeModel,
      host_load_1m: status.resources.hostLoad1m,
      host_free_ram_gb: status.resources.hostAvailableRamGb,
    },
    stats: statsRes.rows[0],
    latest_plan: planRes.rows[0] ?? null,
    active_directives: directivesRes.rows,
    top_open_findings: topFindingsRes.rows,
  });
});

externalRouter.get('/findings', async (req, res) => {
  const db = getPool();
  const conditions: string[] = [];
  const params: unknown[] = [];

  const addFilter = (sql: string, val: unknown) => {
    params.push(val);
    conditions.push(sql.replace('?', `$${params.length}`));
  };

  const verifierStatus =
    typeof req.query.verifier_status === 'string' && req.query.verifier_status
      ? req.query.verifier_status
      : 'verified';
  const triageStatus =
    typeof req.query.triage_status === 'string' && req.query.triage_status
      ? req.query.triage_status
      : 'open';

  if (verifierStatus !== 'all') addFilter('f.verifier_status = ?', verifierStatus);
  if (triageStatus === 'open') {
    conditions.push(`f.triage_status IN ('new', 'confirmed')`);
  } else if (triageStatus !== 'all') {
    addFilter('f.triage_status = ?', triageStatus);
  }
  if (typeof req.query.severity === 'string' && req.query.severity !== 'all') {
    addFilter('f.severity = ?', req.query.severity);
  }
  if (typeof req.query.category === 'string' && req.query.category !== 'all') {
    addFilter('f.category = ?', req.query.category);
  }
  if (typeof req.query.q === 'string' && req.query.q.trim()) {
    params.push(`%${req.query.q.trim()}%`);
    const idx = params.length;
    conditions.push(`(f.title ILIKE $${idx} OR f.description ILIKE $${idx} OR f.target_ref ILIKE $${idx})`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));

  const rowsRes = await db.query(
    `
    SELECT f.id, f.severity, f.category, f.confidence, f.triage_status, f.verifier_status,
           f.title, f.target_ref, LEFT(f.description, 220) AS short_description, f.last_seen_at
    FROM findings f
    ${where}
    ORDER BY
      CASE f.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 ELSE 5 END,
      f.last_seen_at DESC
    LIMIT ${limit}
    `,
    params
  );

  res.json({ count: rowsRes.rows.length, findings: rowsRes.rows });
});

externalRouter.get('/findings/:id', async (req, res) => {
  const db = getPool();
  const result = await db.query(
    `
    SELECT f.*, a.name AS agent_name
    FROM findings f
    LEFT JOIN agents a ON a.id = f.agent_id
    WHERE f.id = $1
    `,
    [req.params.id]
  );
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Finding non trovato' });
    return;
  }
  res.json({ finding: result.rows[0] });
});

const singleTriageSchema = z.object({
  triage_status: z.enum(['new', 'confirmed', 'false_positive', 'resolved', 'ignored']),
  notes: z.string().max(1500).optional(),
});

externalRouter.patch('/findings/:id/triage', async (req, res) => {
  const parsed = singleTriageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parametri triage non validi' });
    return;
  }
  const db = getPool();
  const result = await db.query(
    `
    UPDATE findings
    SET triage_status = $1,
        verifier_notes = COALESCE($2, verifier_notes),
        updated_at = NOW()
    WHERE id = $3
    RETURNING id, title, triage_status, verifier_status
    `,
    [parsed.data.triage_status, parsed.data.notes ?? null, req.params.id]
  );
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Finding non trovato' });
    return;
  }
  res.json({ updated: result.rows[0] });
});

const batchTriageSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50),
  triage_status: z.enum(['new', 'confirmed', 'false_positive', 'resolved', 'ignored']),
  notes: z.string().max(1500).optional(),
});

externalRouter.post('/findings/triage-batch', async (req, res) => {
  const parsed = batchTriageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parametri batch non validi' });
    return;
  }
  const db = getPool();
  const result = await db.query(
    `
    UPDATE findings
    SET triage_status = $1,
        verifier_notes = COALESCE($2, verifier_notes),
        updated_at = NOW()
    WHERE id = ANY($3::uuid[])
    RETURNING id, triage_status
    `,
    [parsed.data.triage_status, parsed.data.notes ?? null, parsed.data.ids]
  );
  res.json({ updated_count: result.rowCount ?? 0, updated: result.rows });
});

const externalDirectiveSchema = z.object({
  mission_id: z.string().uuid().optional(),
  directive_text: z.string().min(4).max(1500),
  priority: z.enum(['high', 'normal']).optional().default('high'),
  replan_now: z.boolean().optional().default(false),
  cancel_pending_queue: z.boolean().optional().default(false),
});

externalRouter.post('/directives', async (req, res) => {
  const parsed = externalDirectiveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Direttiva non valida' });
    return;
  }
  const missionId = await resolveMissionId(parsed.data.mission_id);
  if (!missionId) {
    res.status(404).json({ error: 'Nessuna missione attiva trovata' });
    return;
  }

  const db = getPool();
  const inserted = await db.query(
    `
    INSERT INTO orchestrator_directives (mission_id, directive_text, priority, active)
    VALUES ($1, $2, $3, TRUE)
    RETURNING id, mission_id, directive_text, priority, active, created_at
    `,
    [missionId, parsed.data.directive_text.trim(), parsed.data.priority]
  );

  if (parsed.data.replan_now) {
    await orchestratorEngine.requestReplan(missionId, parsed.data.cancel_pending_queue);
  }

  res.status(201).json({ directive: inserted.rows[0] });
});

externalRouter.post('/replan', async (req, res) => {
  const missionId = await resolveMissionId(
    typeof req.body?.mission_id === 'string' ? req.body.mission_id : undefined
  );
  if (!missionId) {
    res.status(404).json({ error: 'Nessuna missione attiva trovata' });
    return;
  }
  const cancelQueue = req.body?.cancel_pending_queue !== false;
  await orchestratorEngine.requestReplan(missionId, cancelQueue);
  res.json({ ok: true, mission_id: missionId, cancelled_queue: cancelQueue });
});

externalRouter.post('/control/pause', async (_req, res) => {
  await orchestratorEngine.pause();
  res.json({ ok: true, paused: true });
});

externalRouter.post('/control/resume', async (_req, res) => {
  await orchestratorEngine.resume();
  res.json({ ok: true, paused: false });
});
