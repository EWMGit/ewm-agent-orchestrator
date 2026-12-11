import { getConfig } from '../config.js';
import { getPool } from '../db/pool.js';
import { gitCodebaseAdapter } from '../adapters/gitCodebaseAdapter.js';
import type { DiscoveredWorkUnit, SourceAdapter } from '../adapters/types.js';
import { ollamaClient } from '../llm/ollamaClient.js';
import type {
  Agent,
  Finding,
  Mission,
  OrchestratorStatus,
  SystemSettings,
  TriggerType,
  WorkUnit,
} from '../types.js';
import { eventBus } from './eventBus.js';
import { computeFindingFingerprint } from './fingerprint.js';
import { evaluateResources } from './resourceGuard.js';
import { normalizeSeverity, runSpecialistAgent, runVerifierAgent } from './runner.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OrchestratorEngine {
  private adapters = new Map<string, SourceAdapter>();
  private running = false;
  private loopTimer: NodeJS.Timeout | null = null;
  private lastGitPollAt = 0;

  private state: OrchestratorStatus['state'] = 'idle';
  private currentRunId: string | null = null;
  private currentMissionName: string | null = null;
  private currentAgentName: string | null = null;
  private currentUnitTitle: string | null = null;
  private lastActivity = 'Inizializzato';
  private lastError: string | null = null;

  private manualQueue: Array<{ missionId: string; agentId?: string; workUnitId?: string }> = [];

  constructor() {
    this.adapters.set(gitCodebaseAdapter.type, gitCodebaseAdapter);
  }

  public registerAdapter(adapter: SourceAdapter): void {
    this.adapters.set(adapter.type, adapter);
  }

  public async getSettings(): Promise<SystemSettings> {
    const db = getPool();
    const res = await db.query<SystemSettings>('SELECT * FROM system_settings WHERE id = 1');
    return res.rows[0];
  }

  public async getStatus(): Promise<OrchestratorStatus> {
    const settings = await this.getSettings();
    const resources = evaluateResources(settings);
    return {
      state: settings.paused && !this.currentRunId ? 'paused' : this.state,
      paused: settings.paused,
      currentRunId: this.currentRunId,
      currentMissionName: this.currentMissionName,
      currentAgentName: this.currentAgentName,
      currentUnitTitle: this.currentUnitTitle,
      lastActivity: this.lastActivity,
      lastError: this.lastError,
      resources,
    };
  }

  private async broadcastStatus(): Promise<void> {
    const status = await this.getStatus();
    eventBus.emitEvent('status', status);
  }

  public async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    // Crash recovery: chiude eventuali run orfani rimasti 'running' da un riavvio precedente
    const db = getPool();
    const recovered = await db.query(
      `
      UPDATE agent_runs
      SET status = 'aborted',
          error_message = 'Interrotto per riavvio del server (crash recovery)',
          finished_at = NOW()
      WHERE status = 'running'
      RETURNING id
      `
    );
    if (recovered.rowCount && recovered.rowCount > 0) {
      eventBus.log('warn', `Crash recovery: chiusi ${recovered.rowCount} run orfani.`);
    }

    eventBus.log('info', 'Orchestrator avviato. Loop H24 pronto.');
    void this.loop();
  }

  public stop(): void {
    this.running = false;
    if (this.loopTimer) clearTimeout(this.loopTimer);
    ollamaClient.abortActive();
  }

  public async pause(): Promise<void> {
    const db = getPool();
    await db.query('UPDATE system_settings SET paused = TRUE, updated_at = NOW() WHERE id = 1');
    const aborted = ollamaClient.abortActive();
    this.state = 'paused';
    this.lastActivity = aborted
      ? 'Messo in pausa immediata (inferenza LLM interrotta)'
      : 'Messo in pausa';
    eventBus.log('warn', this.lastActivity);
    await this.broadcastStatus();
  }

  public async resume(): Promise<void> {
    const db = getPool();
    await db.query('UPDATE system_settings SET paused = FALSE, updated_at = NOW() WHERE id = 1');
    this.state = 'idle';
    this.lastActivity = 'Ripreso dall\'operatore';
    eventBus.log('info', this.lastActivity);
    await this.broadcastStatus();
  }

  public enqueueManualRun(missionId: string, agentId?: string, workUnitId?: string): void {
    this.manualQueue.push({ missionId, agentId, workUnitId });
    eventBus.log('info', `Run manuale accodato (missione ${missionId.slice(0, 8)}).`);
  }

  public async syncMissionNow(missionId: string): Promise<{ cursor: string; unitsCount: number }> {
    const db = getPool();
    const res = await db.query<Mission>('SELECT * FROM missions WHERE id = $1', [missionId]);
    const mission = res.rows[0];
    if (!mission) throw new Error('Missione non trovata');
    return this.syncAndDiscoverMission(mission);
  }

  private async syncAndDiscoverMission(
    mission: Mission
  ): Promise<{ cursor: string; unitsCount: number }> {
    const adapter = this.adapters.get(mission.adapter_type);
    if (!adapter) throw new Error(`Adapter "${mission.adapter_type}" non registrato`);

    eventBus.log('info', `Sync sorgente per missione "${mission.name}"...`);
    const syncRes = await adapter.sync(mission);
    const db = getPool();

    if (syncRes.cursor !== mission.last_cursor) {
      await db.query(
        'UPDATE missions SET last_cursor = $1, updated_at = NOW() WHERE id = $2',
        [syncRes.cursor, mission.id]
      );
      mission.last_cursor = syncRes.cursor;
    }

    const discovered = await adapter.discoverWorkUnits(mission);
    if (syncRes.commitDiffUnit) {
      discovered.unshift(syncRes.commitDiffUnit);
      eventBus.log('info', `Fast-track commit rilevato: ${syncRes.commitDiffUnit.title}`);
    }

    for (const unit of discovered) {
      await db.query(
        `
        INSERT INTO work_units (mission_id, unit_key, unit_type, title, content_hash, metadata_json)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb)
        ON CONFLICT (mission_id, unit_key) DO UPDATE SET
          title = EXCLUDED.title,
          metadata_json = EXCLUDED.metadata_json,
          last_agent_order = CASE
            WHEN work_units.content_hash <> EXCLUDED.content_hash THEN 0
            ELSE work_units.last_agent_order
          END,
          content_hash = EXCLUDED.content_hash,
          updated_at = NOW()
        `,
        [
          mission.id,
          unit.unit_key,
          unit.unit_type,
          unit.title,
          unit.content_hash,
          JSON.stringify(unit.metadata_json),
        ]
      );
    }

    eventBus.log(
      'info',
      `Missione "${mission.name}" sincronizzata (cursor ${syncRes.cursor.slice(0, 8)}, ${discovered.length} work units).`
    );
    return { cursor: syncRes.cursor, unitsCount: discovered.length };
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const settings = await this.getSettings();
        const manualJob = this.manualQueue.shift();

        if (settings.paused && !manualJob) {
          this.state = 'paused';
          await this.broadcastStatus();
          await sleep(4000);
          continue;
        }

        const resources = evaluateResources(settings);
        if (!resources.canRun && !manualJob) {
          this.state = 'throttled';
          this.lastActivity = resources.throttleReason ?? 'In attesa risorse server';
          eventBus.log('warn', this.lastActivity);
          await this.broadcastStatus();
          await sleep(15_000);
          continue;
        }

        const executed = await this.executeNextCycleStep(settings, manualJob);

        if (executed) {
          const refreshed = await this.getSettings();
          const postRes = evaluateResources(refreshed);
          if (!refreshed.paused && postRes.cooldownSec > 0) {
            this.state = 'cooldown';
            this.lastActivity = `Cooldown ${postRes.cooldownSec}s (fascia ${postRes.profile}, ${postRes.activeThreads} thread)`;
            await this.broadcastStatus();
            await sleep(postRes.cooldownSec * 1000);
          }
        } else {
          this.state = 'idle';
          this.lastActivity = 'Nessun lavoro pendente — in attesa prossimo ciclo';
          await this.broadcastStatus();
          await sleep(10_000);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.state = 'error';
        this.lastError = msg;
        eventBus.log('error', `Errore loop orchestrator: ${msg}`);
        await this.broadcastStatus();
        await sleep(15_000);
      }
    }
  }

  private async executeNextCycleStep(
    settings: SystemSettings,
    manualJob?: { missionId: string; agentId?: string; workUnitId?: string }
  ): Promise<boolean> {
    const db = getPool();
    const cfg = getConfig();

    const missionsRes = manualJob
      ? await db.query<Mission>('SELECT * FROM missions WHERE id = $1', [manualJob.missionId])
      : await db.query<Mission>('SELECT * FROM missions WHERE enabled = TRUE ORDER BY created_at ASC');

    if (missionsRes.rows.length === 0) return false;

    // Sync Git periodico (o se una missione non ha ancora work_units)
    const now = Date.now();
    const shouldPoll = now - this.lastGitPollAt >= cfg.GIT_POLL_INTERVAL_SECONDS * 1000;
    for (const mission of missionsRes.rows) {
      const unitCountRes = await db.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM work_units WHERE mission_id = $1',
        [mission.id]
      );
      if (shouldPoll || Number(unitCountRes.rows[0]?.count ?? 0) === 0) {
        try {
          await this.syncAndDiscoverMission(mission);
        } catch (err) {
          eventBus.log(
            'error',
            `Sync fallito per "${mission.name}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }
    if (shouldPoll) this.lastGitPollAt = now;

    // Seleziona il prossimo step del ciclo 1->2->3->4->5
    for (const mission of missionsRes.rows) {
      const agentsRes = await db.query<Agent>(
        'SELECT * FROM agents WHERE mission_id = $1 AND enabled = TRUE ORDER BY cycle_order ASC',
        [mission.id]
      );
      const agents = agentsRes.rows;
      if (agents.length === 0) continue;

      const specialists = agents.filter((a) => !a.is_verifier);
      const verifier = agents.find((a) => a.is_verifier);

      // 1. Verifica se c'e una richiesta manuale diretta al Verificatore o ci sono >= 4 finding pending
      if (verifier && (!manualJob?.agentId || manualJob.agentId === verifier.id)) {
        const pendingRes = await db.query<Finding>(
          `
          SELECT * FROM findings
          WHERE mission_id = $1 AND verifier_status = 'pending'
          ORDER BY first_seen_at ASC
          LIMIT 6
          `,
          [mission.id]
        );
        const forceVerify =
          manualJob?.agentId === verifier.id || pendingRes.rows.length >= 4;

        if (forceVerify && pendingRes.rows.length > 0) {
          await this.runVerifierStage(
            mission,
            verifier,
            pendingRes.rows,
            settings,
            manualJob ? 'manual' : 'sweep'
          );
          return true;
        }
      }

      if (specialists.length === 0) continue;

      // 2. Seleziona la prossima Work Unit (priorita: commit_diff -> ciclo in corso -> meno recente)
      const maxSpecialistOrder = specialists[specialists.length - 1].cycle_order;
      const unitRes = manualJob?.workUnitId
        ? await db.query<WorkUnit>(
            'SELECT * FROM work_units WHERE id = $1 AND mission_id = $2',
            [manualJob.workUnitId, mission.id]
          )
        : await db.query<WorkUnit>(
            `
            SELECT * FROM work_units
            WHERE mission_id = $1
            ORDER BY
              CASE WHEN unit_type = 'commit_diff' AND last_agent_order < $2 THEN 0 ELSE 1 END,
              CASE WHEN last_agent_order > 0 AND last_agent_order < $2 THEN 0 ELSE 1 END,
              CASE WHEN last_agent_order < $2 THEN 0 ELSE 1 END,
              last_analyzed_at ASC NULLS FIRST,
              unit_key ASC
            LIMIT 1
            `,
            [mission.id, maxSpecialistOrder]
          );

      const unit = unitRes.rows[0];
      if (!unit) continue;

      // Se la unit ha completato tutti gli specialisti (1..4), verifica prima eventuali pending rimasti
      if (!manualJob?.agentId && unit.last_agent_order >= maxSpecialistOrder) {
        if (verifier) {
          const pendingRes = await db.query<Finding>(
            `SELECT * FROM findings WHERE mission_id = $1 AND verifier_status = 'pending' ORDER BY first_seen_at ASC LIMIT 6`,
            [mission.id]
          );
          if (pendingRes.rows.length > 0) {
            await this.runVerifierStage(mission, verifier, pendingRes.rows, settings, 'sweep');
            return true;
          }
        }
        // Riavvia un nuovo giro profondo sulla unit piu vecchia
        await db.query('UPDATE work_units SET last_agent_order = 0 WHERE id = $1', [unit.id]);
        unit.last_agent_order = 0;
      }

      const nextAgent = manualJob?.agentId
        ? specialists.find((a) => a.id === manualJob.agentId) ?? specialists[0]
        : specialists.find((a) => a.cycle_order > unit.last_agent_order) ?? specialists[0];

      const trigger: TriggerType = manualJob
        ? 'manual'
        : unit.unit_type === 'commit_diff'
          ? 'commit'
          : 'sweep';

      await this.runSpecialistStage(mission, nextAgent, unit, settings, trigger);

      // Se era l'ultimo specialista della unit e ci sono finding pending, lo step successivo li passera al Verificatore (stage 5)
      if (nextAgent.cycle_order >= maxSpecialistOrder && verifier) {
        const pendingCount = await db.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM findings WHERE mission_id = $1 AND verifier_status = 'pending'`,
          [mission.id]
        );
        if (Number(pendingCount.rows[0]?.count ?? 0) > 0) {
          const pendingBatch = await db.query<Finding>(
            `SELECT * FROM findings WHERE mission_id = $1 AND verifier_status = 'pending' ORDER BY first_seen_at ASC LIMIT 6`,
            [mission.id]
          );
          const refreshed = await this.getSettings();
          if (!refreshed.paused) {
            await this.runVerifierStage(mission, verifier, pendingBatch.rows, refreshed, trigger);
          }
        }
      }

      return true;
    }

    return false;
  }

  private async runSpecialistStage(
    mission: Mission,
    agent: Agent,
    unit: WorkUnit,
    settings: SystemSettings,
    trigger: TriggerType
  ): Promise<void> {
    const db = getPool();
    const adapter = this.adapters.get(mission.adapter_type);
    if (!adapter) throw new Error(`Adapter "${mission.adapter_type}" non trovato`);

    const resources = evaluateResources(settings);
    const model = agent.model_override?.trim() || resources.activeModel;

    const runRes = await db.query<{ id: string }>(
      `
      INSERT INTO agent_runs (mission_id, agent_id, work_unit_id, trigger_type, target_label, status, model_used)
      VALUES ($1, $2, $3, $4, $5, 'running', $6)
      RETURNING id
      `,
      [mission.id, agent.id, unit.id, trigger, unit.title, model]
    );
    const runId = runRes.rows[0].id;

    this.state = 'running';
    this.currentRunId = runId;
    this.currentMissionName = mission.name;
    this.currentAgentName = `${agent.cycle_order}. ${agent.name}`;
    this.currentUnitTitle = unit.title;
    this.lastActivity = `Esecuzione agente "${agent.name}" su "${unit.title}" (${model}, ${resources.activeThreads} thread)`;
    this.lastError = null;
    eventBus.log('info', this.lastActivity);
    await this.broadcastStatus();

    try {
      const discoveredUnit: DiscoveredWorkUnit = {
        unit_key: unit.unit_key,
        unit_type: unit.unit_type,
        title: unit.title,
        content_hash: unit.content_hash,
        metadata_json: unit.metadata_json,
      };
      const pack = await adapter.buildContextPack(mission, discoveredUnit);
      const compiledSchema = adapter.getCompiledSqlSchema
        ? await adapter.getCompiledSqlSchema(mission)
        : null;

      const existingRes = await db.query<{ title: string }>(
        `
        SELECT title FROM findings
        WHERE mission_id = $1 AND (work_unit_id = $2 OR triage_status = 'false_positive')
        ORDER BY last_seen_at DESC
        LIMIT 25
        `,
        [mission.id, unit.id]
      );

      const { findings, metrics } = await runSpecialistAgent({
        agent,
        model,
        pack,
        existingTitles: existingRes.rows.map((r) => r.title),
        resources,
        toolCtx: {
          mission,
          workspaceRoot: adapter.getWorkspaceRoot(mission),
          compiledSchema,
        },
      });

      let insertedCount = 0;
      for (const f of findings) {
        const targetRef =
          f.target_ref ||
          (f.file_path ? `${f.file_path}${f.line_start ? `:${f.line_start}` : ''}` : unit.unit_key);
        const fingerprint = computeFindingFingerprint({
          category: f.category || agent.slug,
          targetRef,
          symbol: f.symbol,
          title: f.title,
        });
        const evidence = f.file_path
          ? {
              kind: 'code',
              file_path: f.file_path,
              line_start: f.line_start,
              line_end: f.line_end,
              symbol: f.symbol,
              snippet: f.snippet,
            }
          : { kind: 'generic', target_ref: targetRef, snippet: f.snippet };

        const upsert = await db.query<{ id: string; inserted: boolean }>(
          `
          INSERT INTO findings (
            mission_id, run_id, agent_id, work_unit_id, fingerprint,
            category, severity, confidence, title, description,
            target_ref, evidence_json, suggested_fix, verifier_status, triage_status
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, 'pending', 'new')
          ON CONFLICT (mission_id, fingerprint) DO UPDATE SET
            occurrences_count = findings.occurrences_count + 1,
            last_seen_at = NOW(),
            updated_at = NOW()
          RETURNING id, (xmax = 0) AS inserted
          `,
          [
            mission.id,
            runId,
            agent.id,
            unit.id,
            fingerprint,
            f.category || agent.slug,
            normalizeSeverity(f.severity),
            Math.round(f.confidence),
            f.title.slice(0, 240),
            f.description,
            targetRef.slice(0, 300),
            JSON.stringify(evidence),
            f.suggested_fix ?? null,
          ]
        );
        if (upsert.rows[0]?.inserted) {
          insertedCount++;
          eventBus.emitEvent('finding_created', { id: upsert.rows[0].id, title: f.title });
        }
      }

      await db.query(
        `
        UPDATE agent_runs
        SET status = 'completed',
            prompt_tokens = $1,
            output_tokens = $2,
            prefill_ms = $3,
            eval_ms = $4,
            tokens_per_sec = $5,
            tool_calls_count = $6,
            findings_created = $7,
            logs_json = $8::jsonb,
            finished_at = NOW()
        WHERE id = $9
        `,
        [
          metrics.promptTokens,
          metrics.outputTokens,
          metrics.prefillMs,
          metrics.evalMs,
          metrics.tokensPerSec,
          metrics.toolCallsCount,
          insertedCount,
          JSON.stringify(metrics.logs),
          runId,
        ]
      );

      await db.query(
        `
        UPDATE work_units
        SET last_agent_order = GREATEST(last_agent_order, $1),
            last_analyzed_at = NOW(),
            updated_at = NOW()
        WHERE id = $2
        `,
        [agent.cycle_order, unit.id]
      );

      eventBus.log(
        'info',
        `Completato ${agent.name} su "${unit.title}": ${insertedCount} nuovi finding (${metrics.tokensPerSec} tok/s, prefill ${metrics.prefillMs}ms).`
      );
      eventBus.emitEvent('run_update', { runId, status: 'completed' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAbort = /abort/i.test(msg);
      await db.query(
        `UPDATE agent_runs SET status = $1, error_message = $2, finished_at = NOW() WHERE id = $3`,
        [isAbort ? 'aborted' : 'failed', msg.slice(0, 1000), runId]
      );
      eventBus.log(isAbort ? 'warn' : 'error', `Run ${agent.name} ${isAbort ? 'interrotto' : 'fallito'}: ${msg}`);
      eventBus.emitEvent('run_update', { runId, status: isAbort ? 'aborted' : 'failed' });
    } finally {
      this.currentRunId = null;
      this.currentMissionName = null;
      this.currentAgentName = null;
      this.currentUnitTitle = null;
      await this.broadcastStatus();
    }
  }

  private async runVerifierStage(
    mission: Mission,
    verifier: Agent,
    pendingFindings: Finding[],
    settings: SystemSettings,
    trigger: TriggerType
  ): Promise<void> {
    const db = getPool();
    const adapter = this.adapters.get(mission.adapter_type);
    if (!adapter) throw new Error(`Adapter "${mission.adapter_type}" non trovato`);

    const resources = evaluateResources(settings);
    const model = verifier.model_override?.trim() || resources.activeModel;
    const label = `Verifica ${pendingFindings.length} finding pending`;

    const runRes = await db.query<{ id: string }>(
      `
      INSERT INTO agent_runs (mission_id, agent_id, trigger_type, target_label, status, model_used)
      VALUES ($1, $2, $3, $4, 'running', $5)
      RETURNING id
      `,
      [mission.id, verifier.id, trigger, label, model]
    );
    const runId = runRes.rows[0].id;

    this.state = 'running';
    this.currentRunId = runId;
    this.currentMissionName = mission.name;
    this.currentAgentName = `${verifier.cycle_order}. ${verifier.name}`;
    this.currentUnitTitle = label;
    this.lastActivity = `Verifica di ${pendingFindings.length} finding con ${verifier.name} (${model})`;
    this.lastError = null;
    eventBus.log('info', this.lastActivity);
    await this.broadcastStatus();

    try {
      const compiledSchema = adapter.getCompiledSqlSchema
        ? await adapter.getCompiledSqlSchema(mission)
        : null;

      const fpRes = await db.query<{
        title: string;
        target_ref: string;
        verifier_notes: string | null;
      }>(
        `
        SELECT title, target_ref, verifier_notes
        FROM findings
        WHERE mission_id = $1 AND triage_status = 'false_positive'
        ORDER BY updated_at DESC
        LIMIT 15
        `,
        [mission.id]
      );

      const { verdicts, metrics } = await runVerifierAgent({
        agent: verifier,
        model,
        pendingFindings,
        knownFalsePositives: fpRes.rows,
        resources,
        toolCtx: {
          mission,
          workspaceRoot: adapter.getWorkspaceRoot(mission),
          compiledSchema,
        },
      });

      let verifiedCount = 0;
      let rejectedCount = 0;
      const pendingIds = new Set(pendingFindings.map((f) => f.id));

      for (const v of verdicts) {
        if (!pendingIds.has(v.finding_id)) continue;
        if (v.verdict === 'verified') verifiedCount++;
        else rejectedCount++;

        await db.query(
          `
          UPDATE findings
          SET verifier_status = $1,
              verifier_notes = $2,
              severity = COALESCE($3, severity),
              confidence = COALESCE($4, confidence),
              updated_at = NOW()
          WHERE id = $5
          `,
          [
            v.verdict,
            v.notes.slice(0, 1500),
            v.severity ? normalizeSeverity(v.severity) : null,
            v.confidence != null ? Math.round(v.confidence) : null,
            v.finding_id,
          ]
        );
        eventBus.emitEvent('finding_verified', { id: v.finding_id, verdict: v.verdict });
      }

      await db.query(
        `
        UPDATE agent_runs
        SET status = 'completed',
            prompt_tokens = $1,
            output_tokens = $2,
            prefill_ms = $3,
            eval_ms = $4,
            tokens_per_sec = $5,
            tool_calls_count = $6,
            findings_created = $7,
            logs_json = $8::jsonb,
            finished_at = NOW()
        WHERE id = $9
        `,
        [
          metrics.promptTokens,
          metrics.outputTokens,
          metrics.prefillMs,
          metrics.evalMs,
          metrics.tokensPerSec,
          metrics.toolCallsCount,
          verifiedCount,
          JSON.stringify(metrics.logs),
          runId,
        ]
      );

      eventBus.log(
        'info',
        `Verificatore completato: ${verifiedCount} promossi, ${rejectedCount} scartati (${metrics.tokensPerSec} tok/s).`
      );
      eventBus.emitEvent('run_update', { runId, status: 'completed' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAbort = /abort/i.test(msg);
      await db.query(
        `UPDATE agent_runs SET status = $1, error_message = $2, finished_at = NOW() WHERE id = $3`,
        [isAbort ? 'aborted' : 'failed', msg.slice(0, 1000), runId]
      );
      eventBus.log(isAbort ? 'warn' : 'error', `Verificatore ${isAbort ? 'interrotto' : 'fallito'}: ${msg}`);
    } finally {
      this.currentRunId = null;
      this.currentMissionName = null;
      this.currentAgentName = null;
      this.currentUnitTitle = null;
      await this.broadcastStatus();
    }
  }
}

export const orchestratorEngine = new OrchestratorEngine();
