import {robertoRouter} from './routes/roberto.js';
import {readWhatsApp,scheduled} from './orchestrator/roberto.js';
import {configurePriority,lmStatus} from './llm/priority.js';
import {modelPower} from './llm/power.js';
import {modelTestStatus} from './orchestrator/modelTest.js';
import {memoryCheck,checkSemanticMemory} from './orchestrator/localMemory.js';
import {voiceCheck,monitorVoice} from './orchestrator/voice.js';
import {startCapacityChecks} from './orchestrator/capacity.js';
import { debriefStatus } from './orchestrator/debrief.js';
import { checkCrmRead } from './orchestrator/commercialSources.js';
import { commercialRouter } from './routes/commercial.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { requireAuth } from './auth/session.js';
import { getConfig } from './config.js';
import { closePool, getPool, runMigrationsAndSeed } from './db/pool.js';
import { orchestratorEngine } from './orchestrator/engine.js';
import { agentsRouter } from './routes/agents.js';
import { authRouter } from './routes/auth.js';
import { controlRouter } from './routes/control.js';
import { externalRouter } from './routes/external.js';
import { findingsRouter } from './routes/findings.js';
import { mcpRouter, mcpVersion } from './routes/mcp.js';
import { missionsRouter } from './routes/missions.js';
import { nodesRouter } from './routes/nodes.js';
import { orchestratorRouter } from './routes/orchestrator.js';
import { runsRouter } from './routes/runs.js';
import { registerCodebaseTools } from './tools/codebaseTools.js';

async function bootstrap(): Promise<void> {
  const cfg = getConfig();

  // 1. Database migrations & default seed
  await runMigrationsAndSeed();
  if(!cfg.SEED_DEFAULT_MISSION)configurePriority((await getPool().query('SELECT paused,lm_priority FROM system_settings WHERE id=1')).rows[0],true);

  // 2. Registra i plugin tool read-only
  registerCodebaseTools();

  const app = express();
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      referrerPolicy: { policy: 'strict-origin' },
    })
  );
  app.use(
    cors({
      origin: cfg.NODE_ENV === 'development' ? 'http://localhost:5173' : true,
      credentials: true,
    })
  );
  if (!cfg.SEED_DEFAULT_MISSION) {
    app.use('/api/whatsapp/roberto',robertoRouter(getPool()));
    setInterval(()=>{
      const wa=readWhatsApp();
      if(wa)void scheduled(getPool(),wa).catch(()=>console.warn('[commercial] Avviso interno WhatsApp sospeso'));
    },30000).unref();
  }
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  // Healthcheck pubblico per Coolify / Docker
  app.get('/api/health', async (_req, res) => {
    try {
      const status = await getPool().query(cfg.SEED_DEFAULT_MISSION ? 'SELECT 1' :
        `SELECT CASE WHEN count(*)=0 THEN 'idle'
            WHEN NOT bool_and(step=5) AND (SELECT paused FROM system_settings WHERE id=1) THEN 'paused'
            WHEN bool_or(attempts>=3) THEN 'degraded'
            WHEN bool_and(step=5) THEN 'done'
            WHEN NOT EXISTS (SELECT 1 FROM commercial_discovery WHERE id=1 AND enabled) THEN 'paused'
            WHEN max(updated)<now()-interval '20 minutes' THEN 'stale'
            WHEN bool_or(step>0) THEN 'running'
            ELSE 'queued' END AS comparison FROM sales_replay`);
      res.json({ ok: true, ts: new Date().toISOString(), mcpVersion,
        release:'commercial-20261216.14', commercialModels:cfg.SEED_DEFAULT_MISSION?undefined:{chat:cfg.COMMERCIAL_CHAT_MODEL,research:cfg.COMMERCIAL_REVIEW_MODEL}, modelPower:cfg.SEED_DEFAULT_MISSION?undefined:modelPower(),
        synthetic:cfg.SEED_DEFAULT_MISSION ? undefined : {stage:modelTestStatus()}, memoryCheck:modelPower()==='idle'?'idle':memoryCheck(), audioCheck:modelPower()==='idle'?'idle':cfg.COMMERCIAL_VOICE ? voiceCheck() : 'disabled', meetingCheck:cfg.SEED_DEFAULT_MISSION ? undefined : debriefStatus(), comparison:lmStatus().held&&status.rows[0].comparison==='running'?'paused':status.rows[0].comparison });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // Remote MCP Server + OAuth 2.0 Discovery/PKCE/DCR (/.well-known/*, /oauth/*, /mcp)
  app.use('/', mcpRouter);

  // Auth routes
  app.use('/api/auth', authRouter);

  // External API for ChatGPT Custom GPT Actions (Bearer EXTERNAL_API_KEY)
  app.use('/api/external', externalRouter);

  // Protected API routes
  app.use('/api/control', requireAuth, controlRouter);
  app.use('/api/orchestrator', requireAuth, orchestratorRouter);
  app.use('/api/missions', requireAuth, missionsRouter);
  app.use('/api/commercial', requireAuth, commercialRouter);
  app.use('/api/nodes', requireAuth, nodesRouter);
  app.use('/api/agents', requireAuth, agentsRouter);
  app.use('/api/findings', requireAuth, findingsRouter);
  app.use('/api/runs', requireAuth, runsRouter);

  // Serve built React SPA in production
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^\/(?!api\/|mcp\b|oauth\/|\.well-known\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Error handler
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('[http] Unhandled error:', err);
      res.status(500).json({ error: 'Errore interno del server' });
    }
  );

  const server = app.listen(cfg.PORT, '0.0.0.0', () => {
    console.log(`[server] EWM Agent Orchestrator listening on :${cfg.PORT} (${cfg.NODE_ENV})`);
  });

  // 3. Avvia il loop H24 dell'Orchestrator
  if (!cfg.SEED_DEFAULT_MISSION) {
    startCapacityChecks();
    checkSemanticMemory();
    if(cfg.COMMERCIAL_VOICE) monitorVoice();
    void checkCrmRead().then(async ready => {
      if (ready && process.env.EWM_START_DISCOVERY === 'true') {
        await getPool().query('UPDATE commercial_discovery SET enabled=true,initialized=true WHERE id=1 AND NOT initialized');
      }
    }).catch(() => console.warn('[commercial] Verifica Eco CRM non riuscita.'));
  }
  await orchestratorEngine.start();

  const shutdown = async (signal: string) => {
    console.log(`[server] Received ${signal}, shutting down cleanly...`);
    orchestratorEngine.stop();
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
