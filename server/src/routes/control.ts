import {getConfig} from '../config.js';
import { Router } from 'express';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { ollamaClient } from '../llm/ollamaClient.js';
import { orchestratorEngine } from '../orchestrator/engine.js';
import { eventBus } from '../orchestrator/eventBus.js';
import type { LiveEvent } from '../types.js';

export const controlRouter = Router();

controlRouter.get('/status', async (_req, res) => {
  const [status, ollama] = await Promise.all([
    orchestratorEngine.getStatus(),
    ollamaClient.healthCheck(),
  ]);
  res.json({
    status,
    ollama,
    recentLogs: eventBus.getRecentLogs().slice(-60),
  });
});

controlRouter.post('/timed-pause', async (req,res)=>{
  if(getConfig().SEED_DEFAULT_MISSION || req.user?.role!=='admin')return res.sendStatus(403);
  const input=z.object({minutes:z.number().int().min(1).max(1440)}).strict().safeParse(req.body);
  if(!input.success)return res.status(400).json({error:'Scegli una durata fra 1 minuto e 24 ore.'});
  await orchestratorEngine.pause(input.data.minutes);
  return res.json({paused:true});
});

controlRouter.post('/pause', async (_req, res) => {
  await orchestratorEngine.pause();
  res.json({ status: await orchestratorEngine.getStatus() });
});

controlRouter.post('/resume', async (_req, res) => {
  await orchestratorEngine.resume();
  res.json({ status: await orchestratorEngine.getStatus() });
});

const triggerSchema = z.object({
  mission_id: z.string().uuid(),
  agent_id: z.string().uuid().optional(),
  work_unit_id: z.string().uuid().optional(),
});

controlRouter.post('/trigger', (req, res) => {
  const parsed = triggerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parametri trigger non validi', details: parsed.error.flatten() });
    return;
  }
  orchestratorEngine.enqueueManualRun(
    parsed.data.mission_id,
    parsed.data.agent_id,
    parsed.data.work_unit_id
  );
  res.json({ ok: true, queued: true });
});

controlRouter.get('/settings', async (_req, res) => {
  const settings = await orchestratorEngine.getSettings();
  res.json({ settings });
});

const updateSettingsSchema = z.object({
  day_start_hour: z.coerce.number().int().min(0).max(23).optional(),
  day_end_hour: z.coerce.number().int().min(0).max(23).optional(),
  day_threads: z.coerce.number().int().min(1).max(8).optional(),
  night_threads: z.coerce.number().int().min(1).max(8).optional(),
  day_model: z.string().min(1).max(120).optional(),
  night_model: z.string().min(1).max(120).optional(),
  num_ctx: z.coerce.number().int().min(4096).max(65536).optional(),
  day_cooldown_sec: z.coerce.number().int().min(0).max(3600).optional(),
  night_cooldown_sec: z.coerce.number().int().min(0).max(3600).optional(),
  day_max_load: z.coerce.number().min(0.5).max(32).optional(),
  night_max_load: z.coerce.number().min(0.5).max(32).optional(),
  min_free_ram_gb: z.coerce.number().min(2).max(60).optional(),
  verify_min_severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).optional(),
  store_min_severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).optional(),
  rescan_unchanged_days: z.coerce.number().int().min(0).max(365).optional(),
});

controlRouter.patch('/settings', async (req, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Impostazioni non valide', details: parsed.error.flatten() });
    return;
  }

  const entries = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    res.json({ settings: await orchestratorEngine.getSettings() });
    return;
  }

  const sets = entries.map(([k], idx) => `${k} = $${idx + 1}`);
  const values = entries.map(([, v]) => v);
  const db = getPool();
  const updated = await db.query(
    `UPDATE system_settings SET ${sets.join(', ')}, updated_at = NOW() WHERE id = 1 RETURNING *`,
    values
  );

  eventBus.log('info', `Impostazioni risorse aggiornate (${entries.map(([k]) => k).join(', ')}).`);
  res.json({ settings: updated.rows[0] });
});

controlRouter.get('/ollama', async (_req, res) => {
  const health = await ollamaClient.healthCheck();
  res.json(health);
});

controlRouter.get('/events', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (event: LiveEvent) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  // Invia stato iniziale
  const status = await orchestratorEngine.getStatus();
  send({ type: 'status', ts: new Date().toISOString(), payload: status });

  const onEvent = (event: LiveEvent) => send(event);
  eventBus.on('event', onEvent);

  const heartbeat = setInterval(() => {
    res.write(`: ping\n\n`);
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    eventBus.off('event', onEvent);
  });
});
