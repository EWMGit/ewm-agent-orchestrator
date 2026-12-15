import {configurePriority,lmStatus} from '../llm/priority.js';
import {modelBlocked} from '../llm/power.js';
import { commercialStep } from './commercialCycle.js';
import { getConfig } from '../config.js';
import { getPool } from '../db/pool.js';
import { gitCodebaseAdapter } from '../adapters/gitCodebaseAdapter.js';
import type { DiscoveredWorkUnit, SourceAdapter } from '../adapters/types.js';
import { ollamaClient } from '../llm/ollamaClient.js';
import type {
  Agent,
  Finding,
  Mission,
  OrchestratorDirective,
  OrchestratorStatus,
  OrchestratorTask,
  SystemSettings,
  TriggerType,
  WorkUnit,
} from '../types.js';
import { eventBus } from './eventBus.js';
import { computeFindingFingerprint } from './fingerprint.js';
import { pickNextDeterministicWork, unitsWithPendingWork } from './coverage.js';
import { computeFindingCodeHash } from './codeContext.js';
import {
  buildRotatingFallbackTasks,
  classifyFindingSeverity,
  MAX_VERIFY_ATTEMPTS,
  resolvePlannedTasksStrict,
  selectCandidateUnitsForPlanner,
} from './plannerLogic.js';
import { resolveFindingEvidence } from './findingEvidence.js';
import { evaluateResources } from './resourceGuard.js';
import {
  normalizeSeverity,
  runOrchestratorPlanner,
  runSpecialistAgent,
  runVerifierAgent,
} from './runner.js';

/**
 * Il finding esistente era stato archiviato (falso positivo o ignorato) su un codice diverso da quello
 * appena ri-segnalato. Senza hash registrato (finding precedenti a questa versione) non si riapre nulla:
 * l'hash viene salvato ora e fara da riferimento per la prossima volta.
 */
const CODE_CHANGED_SINCE_DISMISSAL_SQL = `(findings.triage_status IN ('false_positive', 'ignored')
  AND findings.evidence_json ? 'code_hash'
  AND EXCLUDED.evidence_json ? 'code_hash'
  AND findings.evidence_json->>'code_hash' <> EXCLUDED.evidence_json->>'code_hash')`;

const REOPENED_NOTE =
  'Riaperto automaticamente: era stato archiviato come falso positivo/ignorato, ma il codice della funzione e cambiato.';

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
  private replanRequestedMissions = new Set<string>();
  private fallbackRotationIndex = 0;
  private consecutivePlannerFailures = new Map<string, number>();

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
      state: (settings.paused||lmStatus().held) && !this.currentRunId ? 'paused' : this.state,
      paused: settings.paused||lmStatus().held,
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

    const db = getPool();
    // Crash recovery: chiude eventuali run orfani e ripristina task 'running' rimasti appesi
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
    await db.query(
      `UPDATE orchestrator_tasks SET status = 'queued', started_at = NULL WHERE status = 'running'`
    );
    if (recovered.rowCount && recovered.rowCount > 0) {
      eventBus.log('warn', `Crash recovery: chiusi ${recovered.rowCount} run orfani.`);
    }

    eventBus.log('info', 'AI Orchestrator avviato. Loop H24 pronto.');
    if(!getConfig().SEED_DEFAULT_MISSION){
      const expire=()=>this.resume(true).catch(()=>eventBus.log('warn','Nuovo tentativo di ripresa programmata tra 5 secondi'));
      void expire();
      setInterval(expire,5000).unref();
    }
    void this.loop();
  }

  public stop(): void {
    this.running = false;
    if (this.loopTimer) clearTimeout(this.loopTimer);
    ollamaClient.abortActive();
  }

  public async pause(minutes:number|null=null): Promise<void> {
    const db = getPool();
    const change=await db.query(`UPDATE system_settings SET paused = TRUE, resume_at=now()+$1::int*interval '1 minute', updated_at = NOW() WHERE id = 1 RETURNING paused,lm_priority`,[minutes]);
    configurePriority(change.rows[0]);
    const aborted = ollamaClient.abortActive();
    this.state = 'paused';
    this.lastActivity = aborted
      ? 'Messo in pausa immediata (inferenza LLM interrotta)'
      : 'Messo in pausa';
    eventBus.log('warn', this.lastActivity);
    await this.broadcastStatus();
  }

  public async resume(expiredOnly=false): Promise<void> {
    const db = getPool();
    const change=await db.query(`UPDATE system_settings SET paused = FALSE, resume_at=NULL, updated_at = NOW()
      WHERE id = 1 AND (NOT $1::boolean OR (paused AND resume_at<=now())) RETURNING paused,lm_priority`,[expiredOnly]);
    if(!change.rowCount)return;
    this.state = 'idle';
    configurePriority(change.rows[0]);
    this.lastActivity = lmStatus().held?'In attesa di LM Studio':expiredOnly?'Pausa temporanea terminata':"Ripreso dall’operatore";
    eventBus.log('info', this.lastActivity);
    await this.broadcastStatus();
  }

  public enqueueManualRun(missionId: string, agentId?: string, workUnitId?: string): void {
    this.manualQueue.push({ missionId, agentId, workUnitId });
    eventBus.log('info', `Run manuale accodato (missione ${missionId.slice(0, 8)}).`);
  }

  public async requestReplan(missionId: string, cancelPendingQueue = false): Promise<void> {
    if (cancelPendingQueue) {
      const db = getPool();
      await db.query(
        `UPDATE orchestrator_tasks SET status = 'cancelled', finished_at = NOW() WHERE mission_id = $1 AND status = 'queued'`,
        [missionId]
      );
    }
    this.replanRequestedMissions.add(missionId);
    eventBus.log('info', `Ripianificazione AI Orchestrator richiesta per missione ${missionId.slice(0, 8)}.`);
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
      this.replanRequestedMissions.add(mission.id);
      eventBus.log('info', `Fast-track commit rilevato: ${syncRes.commitDiffUnit.title} — AI Orchestrator ripianifichera.`);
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
          analyzed_by = CASE
            WHEN work_units.content_hash <> EXCLUDED.content_hash THEN '{}'::jsonb
            ELSE work_units.analyzed_by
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

    // Rimuove le unita che non esistono piu (file esclusi, slice ridimensionati, file cancellati): senza
    // questa pulizia resterebbero in rotazione per sempre. I finding restano (work_unit_id -> NULL).
    const liveKeys = discovered.filter((u) => u.unit_type !== 'commit_diff').map((u) => u.unit_key);
    if (liveKeys.length > 0) {
      await db.query(
        `
        UPDATE orchestrator_tasks SET status = 'cancelled', result_summary = 'Work unit non piu presente', finished_at = NOW()
        WHERE status = 'queued' AND work_unit_id IN (
          SELECT id FROM work_units
          WHERE mission_id = $1 AND unit_type <> 'commit_diff' AND NOT (unit_key = ANY($2::text[]))
        )
        `,
        [mission.id, liveKeys]
      );
      const removed = await db.query(
        `DELETE FROM work_units WHERE mission_id = $1 AND unit_type <> 'commit_diff' AND NOT (unit_key = ANY($2::text[]))`,
        [mission.id, liveKeys]
      );
      if (removed.rowCount && removed.rowCount > 0) {
        eventBus.log('info', `Rimosse ${removed.rowCount} work unit non piu presenti nel repository.`);
      }
    }

    // Pota vecchi commit_diff gia analizzati (>14 giorni) per evitare accumulo infinito in work_units
    await db.query(
      `
      DELETE FROM work_units
      WHERE mission_id = $1
        AND unit_type = 'commit_diff'
        AND last_analyzed_at IS NOT NULL
        AND updated_at < NOW() - INTERVAL '14 days'
      `,
      [mission.id]
    );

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
        if(modelBlocked() || (settings.paused && !getConfig().SEED_DEFAULT_MISSION)){
          this.state=settings.paused?'paused':'idle';
          await this.broadcastStatus();
          await sleep(2000);
          continue;
        }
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

    if (!manualJob && !cfg.SEED_DEFAULT_MISSION && await commercialStep(role => {
      this.state = 'running';
      this.lastActivity = 'Commerciale · ' + role;
      eventBus.log('info', this.lastActivity);
      void this.broadcastStatus().catch(() => {});
    })) return true;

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

    for (const mission of missionsRes.rows) {
      const agentsRes = await db.query<Agent>(
        'SELECT * FROM agents WHERE mission_id = $1 AND enabled = TRUE ORDER BY cycle_order ASC',
        [mission.id]
      );
      const agents = agentsRes.rows;
      if (agents.length === 0) continue;

      const orchestratorAgent = agents.find((a) => a.is_orchestrator);
      const verifier = agents.find((a) => a.is_verifier);
      const specialists = agents.filter((a) => !a.is_verifier && !a.is_orchestrator);

      // 1. Se ci sono >= 4 finding pending eleggibili (verify_attempts < MAX_VERIFY_ATTEMPTS), esegui Stage 5 Verificatore
      if (verifier && (!manualJob?.agentId || manualJob.agentId === verifier.id)) {
        const pendingRes = await db.query<Finding>(
          `
          SELECT * FROM findings
          WHERE mission_id = $1
            AND verifier_status = 'pending'
            AND verify_attempts < $2
          ORDER BY first_seen_at ASC
          LIMIT 2
          `,
          [mission.id, MAX_VERIFY_ATTEMPTS]
        );
        const forceVerify =
          manualJob?.agentId === verifier.id || pendingRes.rows.length >= 2;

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

      // 2. MODALITA AI ORCHESTRATOR (quando l'agente 0. AI Orchestrator e attivo e non c'e override manuale su un altro agente)
      if (orchestratorAgent && (!manualJob?.agentId || manualJob.agentId === orchestratorAgent.id)) {
        const queuedTaskRes = await db.query<OrchestratorTask>(
          `
          SELECT * FROM orchestrator_tasks
          WHERE mission_id = $1 AND status = 'queued'
          ORDER BY priority DESC, created_at ASC
          LIMIT 1
          `,
          [mission.id]
        );

        const needsReplan =
          manualJob?.agentId === orchestratorAgent.id ||
          this.replanRequestedMissions.has(mission.id) ||
          queuedTaskRes.rows.length === 0;

        if (needsReplan) {
          // Prima di ripianificare, valida eventuali finding pending ancora entro il limite tentativi (anti-livelock!)
          if (verifier && !manualJob?.agentId) {
            const pendingRes = await db.query<Finding>(
              `
              SELECT * FROM findings
              WHERE mission_id = $1
                AND verifier_status = 'pending'
                AND verify_attempts < $2
              ORDER BY first_seen_at ASC
              LIMIT 2
              `,
              [mission.id, MAX_VERIFY_ATTEMPTS]
            );
            if (pendingRes.rows.length > 0) {
              await this.runVerifierStage(mission, verifier, pendingRes.rows, settings, 'sweep');
              return true;
            }
          }

          // Solo le unita con almeno un agente che non ha ancora analizzato il codice attuale: se non ce ne
          // sono, niente chiamata al Planner (era un run LLM a vuoto) e l'orchestrator resta in attesa.
          const unitsRes = await db.query<WorkUnit>(
            `SELECT * FROM work_units WHERE mission_id = $1 ORDER BY CASE WHEN unit_type = 'commit_diff' THEN 0 WHEN unit_type = 'worker' THEN 1 ELSE 2 END, last_analyzed_at ASC NULLS FIRST, unit_key ASC`,
            [mission.id]
          );
          const manualPlanner = manualJob?.agentId === orchestratorAgent.id;
          const coverage = unitsWithPendingWork(
            unitsRes.rows,
            specialists,
            new Date(),
            settings.rescan_unchanged_days ?? 30
          );
          this.replanRequestedMissions.delete(mission.id);
          if (coverage.units.length === 0 && !manualPlanner) {
            continue;
          }
          await this.runOrchestratorPlanningStage(
            mission,
            orchestratorAgent,
            specialists,
            settings,
            manualJob ? 'manual' : 'sweep',
            coverage.units.length > 0 ? coverage.units : unitsRes.rows,
            coverage.units.length > 0 ? coverage.dueByUnitId : null
          );
          return true;
        }

        // Esegui il prossimo task pianificato dall'AI Orchestrator!
        const nextTask = queuedTaskRes.rows[0];
        if (nextTask) {
          const assignedAgent =
            specialists.find((a) => a.id === nextTask.agent_id) ?? specialists[0];
          const unitRes = nextTask.work_unit_id
            ? await db.query<WorkUnit>('SELECT * FROM work_units WHERE id = $1', [
                nextTask.work_unit_id,
              ])
            : await db.query<WorkUnit>(
                'SELECT * FROM work_units WHERE mission_id = $1 ORDER BY last_analyzed_at ASC NULLS FIRST LIMIT 1',
                [mission.id]
              );
          const unit = unitRes.rows[0];
          if (!unit) {
            await db.query(
              `UPDATE orchestrator_tasks SET status = 'cancelled', result_summary = 'Work unit non trovata', finished_at = NOW() WHERE id = $1`,
              [nextTask.id]
            );
            return true;
          }

          await this.runSpecialistStage(
            mission,
            assignedAgent,
            unit,
            settings,
            manualJob ? 'manual' : unit.unit_type === 'commit_diff' ? 'commit' : 'sweep',
            nextTask
          );
          return true;
        }
      }

      // 3. Fallback deterministico (se 0. AI Orchestrator e spento o esecuzione manuale diretta su uno specialista)
      if (!manualJob) {
        const unitsRes = await db.query<WorkUnit>('SELECT * FROM work_units WHERE mission_id = $1', [mission.id]);
        const next = pickNextDeterministicWork(
          unitsRes.rows,
          specialists,
          new Date(),
          settings.rescan_unchanged_days ?? 30
        );
        if (!next) continue;
        await this.runSpecialistStage(
          mission,
          next.agent,
          next.unit,
          settings,
          next.unit.unit_type === 'commit_diff' ? 'commit' : 'sweep',
          null
        );
        return true;
      }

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

      if (!manualJob?.agentId && unit.last_agent_order >= maxSpecialistOrder) {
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

      await this.runSpecialistStage(mission, nextAgent, unit, settings, trigger, null);
      return true;
    }

    return false;
  }

  /**
   * Stadio 0: vero AI Orchestrator (Tech Lead / Planner AI).
   * Decide quali Work Units investigare e con quale subagente + brief specifico diverso ogni volta.
   */
  private async runOrchestratorPlanningStage(
    mission: Mission,
    orchestratorAgent: Agent,
    specialists: Agent[],
    settings: SystemSettings,
    trigger: TriggerType,
    allUnits: WorkUnit[],
    dueByUnitId: Map<string, Agent[]> | null
  ): Promise<void> {
    const db = getPool();
    const adapter = this.adapters.get(mission.adapter_type);
    const resources = evaluateResources(settings);
    const model = orchestratorAgent.model_override?.trim() || resources.activeModel;

    const runRes = await db.query<{ id: string }>(
      `
      INSERT INTO agent_runs (mission_id, agent_id, trigger_type, target_label, status, model_used)
      VALUES ($1, $2, $3, $4, 'running', $5)
      RETURNING id
      `,
      [mission.id, orchestratorAgent.id, trigger, 'Pianificazione strategica batch', model]
    );
    const runId = runRes.rows[0].id;

    this.state = 'running';
    this.currentRunId = runId;
    this.currentMissionName = mission.name;
    this.currentAgentName = `0. ${orchestratorAgent.name}`;
    this.currentUnitTitle = 'Decisione strategia & assegnazione brief ai subagenti';
    this.lastActivity = `AI Orchestrator sta pianificando il prossimo batch (${model}, ${resources.activeThreads} thread)`;
    this.lastError = null;
    eventBus.log('info', this.lastActivity);
    await this.broadcastStatus();

    try {
      const [directivesRes, recentTasksRes, recentFindingsRes, lastPlanRes] =
        await Promise.all([
          db.query<OrchestratorDirective>(
            `SELECT * FROM orchestrator_directives WHERE mission_id = $1 AND active = TRUE ORDER BY CASE WHEN priority = 'high' THEN 0 ELSE 1 END, created_at DESC LIMIT 8`,
            [mission.id]
          ),
          db.query<{
            agent_slug: string;
            unit_key: string | null;
            title: string;
            status: string;
            result_summary: string | null;
          }>(
            `
            SELECT a.slug AS agent_slug, w.unit_key, t.title, t.status, t.result_summary
            FROM orchestrator_tasks t
            LEFT JOIN agents a ON a.id = t.agent_id
            LEFT JOIN work_units w ON w.id = t.work_unit_id
            WHERE t.mission_id = $1 AND t.status IN ('completed', 'failed')
            ORDER BY t.finished_at DESC NULLS LAST
            LIMIT 15
            `,
            [mission.id]
          ),
          db.query<Finding>(
            `
            SELECT id, category, severity, title, target_ref, verifier_status, triage_status
            FROM findings
            WHERE mission_id = $1
            ORDER BY last_seen_at DESC
            LIMIT 15
            `,
            [mission.id]
          ),
          db.query<{ strategic_summary: string }>(
            `SELECT strategic_summary FROM orchestrator_plans WHERE mission_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [mission.id]
          ),
        ]);

      const directives = directivesRes.rows;

      // Quote bilanciate per categoria: garantisce che gli slice non vengano mai schiacciati da commit_diff/worker
      const prioritizedUnits = selectCandidateUnitsForPlanner(allUnits, directives);

      const compiledSchema = adapter?.getCompiledSqlSchema
        ? await adapter.getCompiledSqlSchema(mission)
        : null;

      const { plan, metrics } = await runOrchestratorPlanner({
        orchestratorAgent,
        model,
        missionName: mission.name,
        missionDescription: mission.description,
        directives: directives.map((d) => ({
          directive_text: d.directive_text,
          priority: d.priority,
        })),
        specialists: specialists.map((s) => ({ slug: s.slug, name: s.name, role: s.role })),
        candidateUnits: prioritizedUnits.map((u) => ({
          unit_key: u.unit_key,
          unit_type: u.unit_type,
          title: u.title,
          last_agent_order: u.last_agent_order,
          last_analyzed_at: u.last_analyzed_at,
          files_count: Array.isArray(u.metadata_json.files) ? u.metadata_json.files.length : 0,
          tables: Array.isArray(u.metadata_json.tables)
            ? (u.metadata_json.tables as string[])
            : [],
          due_agents: dueByUnitId ? (dueByUnitId.get(u.id) ?? []).map((a) => a.slug) : null,
        })),
        recentTasks: recentTasksRes.rows,
        recentFindings: recentFindingsRes.rows,
        lastPlanSummary: lastPlanRes.rows[0]?.strategic_summary ?? null,
        sqlWarnings: compiledSchema?.warnings ?? [],
        resources,
      });

      const validFindingIds = new Set(recentFindingsRes.rows.map((f) => f.id));
      const { accepted, rejectedReasons } = resolvePlannedTasksStrict(
        plan?.tasks ?? [],
        specialists,
        prioritizedUnits,
        validFindingIds,
        dueByUnitId
          ? (agent, unit) => (dueByUnitId.get(unit.id) ?? []).some((a) => a.id === agent.id)
          : undefined
      );

      for (const reason of rejectedReasons) {
        eventBus.log('warn', `Planner task scartato (strict matching): ${reason}`);
        metrics.logs.push({ ts: new Date().toISOString(), level: 'warn', msg: `Scartato: ${reason}` });
      }

      const finalTasks =
        accepted.length > 0
          ? accepted
          : buildRotatingFallbackTasks(
              specialists,
              prioritizedUnits,
              this.fallbackRotationIndex++,
              2,
              dueByUnitId ?? undefined
            );

      const strategicSummary =
        accepted.length > 0 && plan?.strategic_summary
          ? plan.strategic_summary
          : 'Piano fallback rotativo automatico: l\'AI Orchestrator non ha prodotto task validi in questo turno.';
      const focusAreas = plan?.focus_areas ?? [];

      const planInsert = await db.query<{ id: string }>(
        `
        INSERT INTO orchestrator_plans (mission_id, run_id, strategic_summary, focus_areas_json, tasks_created)
        VALUES ($1, $2, $3, $4::jsonb, $5)
        RETURNING id
        `,
        [mission.id, runId, strategicSummary, JSON.stringify(focusAreas), finalTasks.length]
      );
      const planId = planInsert.rows[0].id;

      for (const item of finalTasks) {
        await db.query(
          `
          INSERT INTO orchestrator_tasks (
            mission_id, plan_id, agent_id, work_unit_id, parent_finding_id,
            priority, title, brief, rationale, status
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'queued')
          `,
          [
            mission.id,
            planId,
            item.agent.id,
            item.unit.id,
            item.parentFindingId,
            item.priority,
            item.title,
            item.brief,
            item.rationale,
          ]
        );
      }

      const createdTasks = finalTasks.length;
      this.consecutivePlannerFailures.set(mission.id, 0);

      await db.query(
        `
        UPDATE agent_runs
        SET status = 'completed',
            prompt_tokens = $1,
            output_tokens = $2,
            prefill_ms = $3,
            eval_ms = $4,
            tokens_per_sec = $5,
            findings_created = $6,
            logs_json = $7::jsonb,
            finished_at = NOW()
        WHERE id = $8
        `,
        [
          metrics.promptTokens,
          metrics.outputTokens,
          metrics.prefillMs,
          metrics.evalMs,
          metrics.tokensPerSec,
          createdTasks,
          JSON.stringify(metrics.logs),
          runId,
        ]
      );

      eventBus.log(
        'info',
        `AI Orchestrator ha generato un nuovo piano con ${createdTasks} task mirati (${metrics.tokensPerSec} tok/s): "${strategicSummary.slice(0, 120)}..."`
      );
      eventBus.emitEvent('plan_created', { planId, tasksCreated: createdTasks, strategicSummary });
      eventBus.emitEvent('run_update', { runId, status: 'completed' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAbort = /abort/i.test(msg);
      await db.query(
        `UPDATE agent_runs SET status = $1, error_message = $2, finished_at = NOW() WHERE id = $3`,
        [isAbort ? 'aborted' : 'failed', msg.slice(0, 1000), runId]
      );
      eventBus.log(isAbort ? 'warn' : 'error', `AI Orchestrator ${isAbort ? 'interrotto' : 'fallito'}: ${msg}`);

      // Anti-livelock sul Planner: dopo 2 eccezioni consecutive (non abort), accoda un batch fallback rotativo
      if (!isAbort) {
        const failures = (this.consecutivePlannerFailures.get(mission.id) ?? 0) + 1;
        this.consecutivePlannerFailures.set(mission.id, failures);
        if (failures >= 2) {
          this.consecutivePlannerFailures.set(mission.id, 0);
          try {
            const fallback = buildRotatingFallbackTasks(
              specialists,
              allUnits.slice(0, 20),
              this.fallbackRotationIndex++,
              2,
              dueByUnitId ?? undefined
            );
            for (const item of fallback) {
              await db.query(
                `
                INSERT INTO orchestrator_tasks (
                  mission_id, agent_id, work_unit_id, priority, title, brief, rationale, status
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, 'queued')
                `,
                [mission.id, item.agent.id, item.unit.id, item.priority, item.title, item.brief, item.rationale]
              );
            }
            if (fallback.length > 0) {
              eventBus.log(
                'warn',
                `Anti-livelock Planner: accodati ${fallback.length} task fallback rotativi dopo 2 errori consecutivi.`
              );
            }
          } catch {
            // ignore secondary error
          }
        }
      }
    } finally {
      this.currentRunId = null;
      this.currentMissionName = null;
      this.currentAgentName = null;
      this.currentUnitTitle = null;
      await this.broadcastStatus();
    }
  }

  private async runSpecialistStage(
    mission: Mission,
    agent: Agent,
    unit: WorkUnit,
    settings: SystemSettings,
    trigger: TriggerType,
    assignedTask: OrchestratorTask | null
  ): Promise<void> {
    const db = getPool();
    const adapter = this.adapters.get(mission.adapter_type);
    if (!adapter) throw new Error(`Adapter "${mission.adapter_type}" non trovato`);

    const resources = evaluateResources(settings);
    const model = agent.model_override?.trim() || resources.activeModel;
    const targetLabel = assignedTask ? `${assignedTask.title} (${unit.title})` : unit.title;

    if (assignedTask) {
      await db.query(
        `UPDATE orchestrator_tasks SET status = 'running', started_at = NOW() WHERE id = $1`,
        [assignedTask.id]
      );
      eventBus.emitEvent('task_update', { taskId: assignedTask.id, status: 'running' });
    }

    const runRes = await db.query<{ id: string }>(
      `
      INSERT INTO agent_runs (mission_id, agent_id, work_unit_id, trigger_type, target_label, status, model_used)
      VALUES ($1, $2, $3, $4, $5, 'running', $6)
      RETURNING id
      `,
      [mission.id, agent.id, unit.id, trigger, targetLabel.slice(0, 240), model]
    );
    const runId = runRes.rows[0].id;

    this.state = 'running';
    this.currentRunId = runId;
    this.currentMissionName = mission.name;
    this.currentAgentName = `${agent.cycle_order}. ${agent.name}`;
    this.currentUnitTitle = targetLabel;
    this.lastActivity = `Esecuzione "${agent.name}" su "${targetLabel}" (${model}, ${resources.activeThreads} thread)`;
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
        assignedTask: assignedTask
          ? {
              title: assignedTask.title,
              brief: assignedTask.brief,
              rationale: assignedTask.rationale,
            }
          : null,
        resources,
        toolCtx: {
          mission,
          workspaceRoot: adapter.getWorkspaceRoot(mission),
          compiledSchema,
        },
      });

      let insertedCount = 0;
      let droppedCount = 0;
      const insertedTitles: string[] = [];
      const workspaceRoot = adapter.getWorkspaceRoot(mission);
      let belowThresholdCount = 0;
      let reopenedCount = 0;
      for (const f of findings) {
        // Soglie di gravita: sotto store_min_severity il finding non si salva, sotto verify_min_severity
        // va in triage senza consumare tempo del Verificatore
        const severity = normalizeSeverity(f.severity);
        const destiny = classifyFindingSeverity(severity, settings);
        if (destiny === 'drop') {
          belowThresholdCount++;
          metrics.logs.push({
            ts: new Date().toISOString(),
            level: 'info',
            msg: `Finding non salvato (gravita ${severity} sotto la soglia ${settings.store_min_severity}): ${f.title.slice(0, 120)}`,
          });
          continue;
        }
        // Categoria forzata allo slug dell'agente: dedup stabile, niente categorie inventate dal modello
        const category = agent.slug;
        let targetRef: string;
        let evidence: Record<string, unknown>;

        if (f.file_path) {
          // Snippet ricavato dalle righe REALI del file: il modello non deve ricopiarlo (meno token
          // generati) e i finding su file/righe inesistenti vengono scartati deterministicamente.
          const resolved = await resolveFindingEvidence(workspaceRoot, f);
          if (!resolved.ok) {
            droppedCount++;
            metrics.logs.push({
              ts: new Date().toISOString(),
              level: 'warn',
              msg: `Finding scartato (${resolved.reason}): ${f.title.slice(0, 120)}`,
            });
            continue;
          }
          targetRef = resolved.targetRef;
          // Hash della funzione che contiene il finding: se un falso positivo viene ri-segnalato su codice
          // diverso da quello archiviato, torna in verifica invece di restare nascosto per sempre.
          const codeHash = await computeFindingCodeHash(
            workspaceRoot,
            resolved.filePath,
            resolved.lineStart,
            resolved.lineEnd
          );
          evidence = {
            kind: 'code',
            file_path: resolved.filePath,
            line_start: resolved.lineStart,
            line_end: resolved.lineEnd,
            symbol: f.symbol,
            snippet: resolved.snippet,
            ...(codeHash ? { code_hash: codeHash } : {}),
          };
        } else {
          targetRef = f.target_ref || unit.unit_key;
          evidence = { kind: 'generic', target_ref: targetRef, snippet: f.snippet };
        }

        const fingerprint = computeFindingFingerprint({
          category,
          targetRef,
          symbol: f.symbol,
          title: f.title,
        });

        const upsert = await db.query<{ id: string; inserted: boolean; reopened: boolean }>(
          `
          INSERT INTO findings (
            mission_id, run_id, agent_id, work_unit_id, fingerprint,
            category, severity, confidence, title, description,
            target_ref, evidence_json, suggested_fix, verifier_status, verifier_notes, triage_status
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, 'new')
          ON CONFLICT (mission_id, fingerprint) DO UPDATE SET
            occurrences_count = findings.occurrences_count + 1,
            last_seen_at = NOW(),
            updated_at = NOW(),
            evidence_json = CASE
              WHEN EXCLUDED.evidence_json ? 'code_hash' THEN EXCLUDED.evidence_json
              ELSE findings.evidence_json
            END,
            triage_status = CASE WHEN ${CODE_CHANGED_SINCE_DISMISSAL_SQL} THEN 'new' ELSE findings.triage_status END,
            verifier_status = CASE WHEN ${CODE_CHANGED_SINCE_DISMISSAL_SQL} THEN EXCLUDED.verifier_status ELSE findings.verifier_status END,
            verify_attempts = CASE WHEN ${CODE_CHANGED_SINCE_DISMISSAL_SQL} THEN 0 ELSE findings.verify_attempts END,
            verifier_notes = CASE WHEN ${CODE_CHANGED_SINCE_DISMISSAL_SQL} THEN $16 ELSE findings.verifier_notes END,
            suggested_fix = CASE WHEN ${CODE_CHANGED_SINCE_DISMISSAL_SQL} THEN NULL ELSE findings.suggested_fix END
          RETURNING id, (xmax = 0) AS inserted, (triage_status = 'new' AND verifier_notes = $16) AS reopened
          `,
          [
            mission.id,
            runId,
            agent.id,
            unit.id,
            fingerprint,
            category,
            severity,
            Math.round(f.confidence),
            f.title.slice(0, 240),
            f.description,
            targetRef.slice(0, 300),
            JSON.stringify(evidence),
            null, // suggested_fix: proposto dal Verificatore solo per i finding confermati high/critical
            destiny,
            destiny === 'skipped'
              ? `Non verificato automaticamente: gravita ${severity} sotto la soglia di verifica (${settings.verify_min_severity}).`
              : null,
            REOPENED_NOTE,
          ]
        );
        if (upsert.rows[0] && !upsert.rows[0].inserted && upsert.rows[0].reopened) {
          reopenedCount++;
          metrics.logs.push({
            ts: new Date().toISOString(),
            level: 'info',
            msg: `Finding archiviato come falso positivo riaperto (codice cambiato): ${f.title.slice(0, 120)}`,
          });
        }
        if (upsert.rows[0]?.inserted) {
          insertedCount++;
          insertedTitles.push(`[${f.severity.toUpperCase()}] ${f.title}`);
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
            analyzed_by = COALESCE(analyzed_by, '{}'::jsonb) || jsonb_build_object($3::text, NOW()),
            updated_at = NOW()
        WHERE id = $2 AND content_hash = $4
        `,
        [agent.cycle_order, unit.id, agent.slug, unit.content_hash]
      );

      if (assignedTask) {
        const summary =
          insertedCount > 0
            ? `${insertedCount} nuovi finding (${metrics.tokensPerSec} tok/s): ${insertedTitles.slice(0, 3).join('; ')}`
            : `Nessun nuovo problema rilevato (${metrics.tokensPerSec} tok/s)`;
        await db.query(
          `UPDATE orchestrator_tasks SET status = 'completed', result_summary = $1, finished_at = NOW() WHERE id = $2`,
          [summary.slice(0, 500), assignedTask.id]
        );
        eventBus.emitEvent('task_update', { taskId: assignedTask.id, status: 'completed' });
      }

      eventBus.log(
        'info',
        `Completato ${agent.name} su "${targetLabel}": ${insertedCount} nuovi finding${droppedCount > 0 ? `, ${droppedCount} scartati (file/righe inesistenti)` : ""}${belowThresholdCount > 0 ? `, ${belowThresholdCount} sotto soglia di gravita` : ""}${reopenedCount > 0 ? `, ${reopenedCount} falsi positivi riaperti (codice cambiato)` : ""} (${metrics.tokensPerSec} tok/s, prefill ${metrics.prefillMs}ms).`
      );
      eventBus.emitEvent('run_update', { runId, status: 'completed' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAbort = /abort/i.test(msg);
      await db.query(
        `UPDATE agent_runs SET status = $1, error_message = $2, finished_at = NOW() WHERE id = $3`,
        [isAbort ? 'aborted' : 'failed', msg.slice(0, 1000), runId]
      );
      if (assignedTask) {
        await db.query(
          `UPDATE orchestrator_tasks SET status = $1, result_summary = $2, finished_at = NOW() WHERE id = $3`,
          [isAbort ? 'queued' : 'failed', msg.slice(0, 400), assignedTask.id]
        );
      }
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
      // Incrementa subito verify_attempts per ogni finding del batch (anti-livelock garantito anche su crash/timeout!)
      const batchIds = pendingFindings.map((f) => f.id);
      await db.query(
        `UPDATE findings SET verify_attempts = verify_attempts + 1, updated_at = NOW() WHERE id = ANY($1::uuid[])`,
        [batchIds]
      );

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
      const handledIds = new Set<string>();

      for (const v of verdicts) {
        if (!pendingIds.has(v.finding_id)) continue;
        handledIds.add(v.finding_id);
        if (v.verdict === 'verified') verifiedCount++;
        else rejectedCount++;

        await db.query(
          `
          UPDATE findings
          SET verifier_status = $1,
              verifier_notes = $2,
              severity = COALESCE($3, severity),
              confidence = COALESCE($4, confidence),
              suggested_fix = COALESCE($6, suggested_fix),
              updated_at = NOW()
          WHERE id = $5
          `,
          [
            v.verdict,
            v.notes.slice(0, 1500),
            v.severity ? normalizeSeverity(v.severity) : null,
            v.confidence != null ? Math.round(v.confidence) : null,
            v.finding_id,
            v.verdict === 'verified' && v.suggested_fix?.trim()
              ? v.suggested_fix.trim().slice(0, 800)
              : null,
          ]
        );
        eventBus.emitEvent('finding_verified', { id: v.finding_id, verdict: v.verdict });
      }

      // Segna una nota esplicita sui finding che hanno raggiunto MAX_VERIFY_ATTEMPTS senza verdetto
      const unhandledIds = batchIds.filter((id) => !handledIds.has(id));
      if (unhandledIds.length > 0) {
        await db.query(
          `
          UPDATE findings
          SET verifier_notes = COALESCE(verifier_notes, 'Verifica automatica non conclusa dopo 3 tentativi — richiesta revisione manuale.')
          WHERE id = ANY($1::uuid[]) AND verifier_status = 'pending' AND verify_attempts >= $2
          `,
          [unhandledIds, MAX_VERIFY_ATTEMPTS]
        );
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
      if (isAbort) {
        // Pausa dell'operatore: il tentativo non dice nulla sul finding, restituisci verify_attempts.
        // I crash di Ollama invece contano (il client ha gia ritentato una volta): anti-livelock se un
        // finding fa crashare il modello in modo ripetibile.
        await db.query(
          `UPDATE findings SET verify_attempts = GREATEST(verify_attempts - 1, 0), updated_at = NOW() WHERE id = ANY($1::uuid[]) AND verifier_status = 'pending'`,
          [pendingFindings.map((f) => f.id)]
        );
      }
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
