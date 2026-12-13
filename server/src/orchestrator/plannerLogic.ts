import type { Agent, OrchestratorDirective, Severity, WorkUnit } from '../types.js';
import type { PlannedTaskItem } from './runner.js';

export const MAX_VERIFY_ATTEMPTS = 3;
export const MAX_PLANNER_CANDIDATES = 25;

const SEVERITY_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

export function severityRank(s: Severity): number {
  return SEVERITY_RANK[s] ?? SEVERITY_RANK.medium;
}

/**
 * Destino di un nuovo finding in base alle soglie di gravita:
 * - 'drop': non salvato (sotto store_min_severity)
 * - 'skipped': salvato, va in triage senza passare dal Verificatore (sotto verify_min_severity)
 * - 'pending': salvato e messo in coda di verifica
 */
export function classifyFindingSeverity(
  severity: Severity,
  thresholds: { verify_min_severity?: Severity | null; store_min_severity?: Severity | null }
): 'drop' | 'skipped' | 'pending' {
  const rank = severityRank(severity);
  if (rank < severityRank(thresholds.store_min_severity ?? 'info')) return 'drop';
  if (rank < severityRank(thresholds.verify_min_severity ?? 'info')) return 'skipped';
  return 'pending';
}

/**
 * Data in formato YYYY-MM-DD da un valore TIMESTAMPTZ.
 * node-postgres restituisce le colonne TIMESTAMPTZ come Date (non stringhe): chiamare .slice() sul
 * valore grezzo faceva fallire ogni pianificazione appena una work unit era stata analizzata.
 */
export function toIsoDay(value: Date | string | null | undefined): string | null {
  if (value == null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Seleziona un pool bilanciato di Work Units per il Planner AI garantendo quote dedicate:
 * - max 3 commit_diff non ancora completati (piu recenti prima)
 * - max 4 worker (meno recenti prima)
 * - max 6 unit che matchano le direttive attive
 * - resto (>= 12 slot) riservato agli slice ordinati per last_analyzed_at ASC NULLS FIRST
 * Evita che l'accumulo di commit_diff faccia sparire gli slice dal prompt del Planner.
 */
export function selectCandidateUnitsForPlanner(
  allUnits: WorkUnit[],
  directives: Pick<OrchestratorDirective, 'directive_text'>[],
  maxTotal = MAX_PLANNER_CANDIDATES
): WorkUnit[] {
  const selected: WorkUnit[] = [];
  const seen = new Set<string>();

  const addUpTo = (list: WorkUnit[], cap: number) => {
    let added = 0;
    for (const u of list) {
      if (selected.length >= maxTotal || added >= cap) break;
      if (seen.has(u.unit_key)) continue;
      seen.add(u.unit_key);
      selected.push(u);
      added++;
    }
  };

  // 1. Max 3 commit_diff non ancora analizzati (piu recenti prima)
  const pendingCommits = allUnits
    .filter((u) => u.unit_type === 'commit_diff' && !u.last_analyzed_at)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  addUpTo(pendingCommits, 3);

  // 2. Max 4 worker (meno recenti / mai analizzati prima)
  const workers = allUnits
    .filter((u) => u.unit_type === 'worker')
    .sort((a, b) => {
      const aTime = a.last_analyzed_at ? new Date(a.last_analyzed_at).getTime() : 0;
      const bTime = b.last_analyzed_at ? new Date(b.last_analyzed_at).getTime() : 0;
      return aTime - bTime;
    });
  addUpTo(workers, 4);

  // 3. Max 6 unit che matchano le parole chiave delle Direttive attive
  const directiveTokens = directives.flatMap((d) =>
    d.directive_text
      .toLowerCase()
      .replace(/[^a-z0-9àèéìòù_-]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
  );
  if (directiveTokens.length > 0) {
    const matched = allUnits
      .filter((u) => {
        const hay = `${u.unit_key} ${u.title} ${JSON.stringify(u.metadata_json)}`.toLowerCase();
        return directiveTokens.some((tok) => hay.includes(tok));
      })
      .sort((a, b) => {
        const aTime = a.last_analyzed_at ? new Date(a.last_analyzed_at).getTime() : 0;
        const bTime = b.last_analyzed_at ? new Date(b.last_analyzed_at).getTime() : 0;
        return aTime - bTime;
      });
    addUpTo(matched, 6);
  }

  // 4. Tutti gli slot rimanenti riservati agli slice (copertura rotativa garantita)
  const slices = allUnits
    .filter((u) => u.unit_type === 'slice' || u.unit_type === 'custom')
    .sort((a, b) => {
      const aTime = a.last_analyzed_at ? new Date(a.last_analyzed_at).getTime() : 0;
      const bTime = b.last_analyzed_at ? new Date(b.last_analyzed_at).getTime() : 0;
      if (aTime !== bTime) return aTime - bTime;
      const aFiles = Array.isArray(a.metadata_json.files) ? a.metadata_json.files.length : 0;
      const bFiles = Array.isArray(b.metadata_json.files) ? b.metadata_json.files.length : 0;
      return bFiles - aFiles;
    });
  addUpTo(slices, maxTotal - selected.length);

  // 5. Eventuali slot ancora liberi se ci sono pochissimi slice
  if (selected.length < maxTotal) {
    addUpTo(allUnits, maxTotal - selected.length);
  }

  return selected;
}

export interface ResolvedPlannedTask {
  agent: Agent;
  unit: WorkUnit;
  priority: number;
  title: string;
  brief: string;
  rationale: string;
  parentFindingId: string | null;
}

/**
 * Valida i task proposti dall'AI Orchestrator accettando SOLO corrispondenze ESATTE
 * su `agent_slug` e `unit_key` (tra le unit effettivamente fornite nel prompt).
 * Nessuna rimappatura silenziosa (es. `worker:core-11` -> `worker:core-1` viene SCARTATO).
 */
export function resolvePlannedTasksStrict(
  plannedItems: PlannedTaskItem[],
  specialists: Agent[],
  candidateUnits: WorkUnit[],
  validFindingIds: Set<string>,
  /** Se presente, rifiuta le coppie (agente, unita) gia analizzate sul codice attuale, salvo follow-up di un finding. */
  isAgentDue?: (agent: Agent, unit: WorkUnit) => boolean
): { accepted: ResolvedPlannedTask[]; rejectedReasons: string[] } {
  const specialistBySlug = new Map(specialists.map((s) => [s.slug.toLowerCase(), s]));
  const candidateByKey = new Map(candidateUnits.map((u) => [u.unit_key, u]));

  const accepted: ResolvedPlannedTask[] = [];
  const rejectedReasons: string[] = [];
  const dedupePair = new Set<string>();

  for (const item of plannedItems) {
    const slugKey = item.agent_slug.trim().toLowerCase();
    const agent = specialistBySlug.get(slugKey);
    if (!agent) {
      rejectedReasons.push(`agent_slug sconosciuto "${item.agent_slug}" (task "${item.title}")`);
      continue;
    }

    const unitKey = item.unit_key.trim();
    const unit = candidateByKey.get(unitKey);
    if (!unit) {
      rejectedReasons.push(`unit_key non valido o fuori pool "${item.unit_key}" (task "${item.title}")`);
      continue;
    }

    const parentFindingId =
      item.parent_finding_id && validFindingIds.has(item.parent_finding_id)
        ? item.parent_finding_id
        : null;

    if (isAgentDue && !parentFindingId && !isAgentDue(agent, unit)) {
      rejectedReasons.push(`${agent.slug} ha gia analizzato ${unit.unit_key} e il codice non e cambiato`);
      continue;
    }

    const pairKey = `${agent.id}:${unit.id}`;
    if (dedupePair.has(pairKey)) {
      rejectedReasons.push(`task duplicato per (${agent.slug}, ${unit.unit_key})`);
      continue;
    }
    dedupePair.add(pairKey);


    accepted.push({
      agent,
      unit,
      priority: Math.min(100, Math.max(1, item.priority)),
      title: item.title.trim().slice(0, 200),
      brief: item.brief.trim().slice(0, 800),
      rationale: (item.rationale || '').trim().slice(0, 500),
      parentFindingId,
    });
  }

  return { accepted, rejectedReasons };
}

/**
 * Genera task di fallback ruotando tra tutti gli specialisti (mai fisso su Sicurezza+Flussi)
 * e scegliendo le unita meno recenti.
 */
export function buildRotatingFallbackTasks(
  specialists: Agent[],
  candidateUnits: WorkUnit[],
  rotationIndex: number,
  count = 2,
  /** Se presente, per ogni unita si sceglie solo tra gli agenti che non l'hanno ancora analizzata. */
  dueAgentsByUnitId?: Map<string, Agent[]>
): ResolvedPlannedTask[] {
  if (specialists.length === 0 || candidateUnits.length === 0) return [];

  const tasks: ResolvedPlannedTask[] = [];
  const total = Math.min(count, specialists.length);
  for (let i = 0; i < total; i++) {
    const unit = candidateUnits[i % candidateUnits.length];
    const pool = dueAgentsByUnitId ? dueAgentsByUnitId.get(unit.id) ?? [] : specialists;
    if (pool.length === 0) continue;
    const agent = pool[(rotationIndex + i) % pool.length];
    if (tasks.some((t) => t.agent.id === agent.id && t.unit.id === unit.id)) continue;
    tasks.push({
      agent,
      unit,
      priority: 40,
      title: `Analisi rotativa ${agent.name} su ${unit.title}`,
      brief: `Esegui un'analisi mirata di ${agent.role} sui file e sullo schema SQL collegato a ${unit.title}. Segnala solo problemi reali dimostrabili nel codice.`,
      rationale: 'Fallback rotativo anti-stallo del Planner',
      parentFindingId: null,
    });
  }
  return tasks;
}
