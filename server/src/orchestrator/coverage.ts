/**
 * Copertura delle work unit: quali agenti hanno gia analizzato il contenuto ATTUALE di un'unita.
 *
 * Prima ogni unita veniva rianalizzata a rotazione H24 anche se il codice non era cambiato: stesso modello,
 * temperatura 0.12, quindi quasi sempre gli stessi finding (poi scartati dalla dedup) a ~8 minuti di CPU
 * per run. Ora un agente rianalizza un'unita invariata solo dopo `rescan_unchanged_days` giorni
 * (0 = mai); quando nessuna unita ha lavoro in sospeso l'orchestrator resta fermo invece di girare a vuoto.
 *
 * `analyzed_by` (JSONB su work_units) mappa slug agente -> ISO timestamp e viene azzerato quando cambia
 * il content_hash dell'unita.
 */
import type { Agent, WorkUnit } from '../types.js';

export type AnalyzedByMap = Record<string, string>;

const DAY_MS = 24 * 60 * 60 * 1000;

export function readAnalyzedBy(unit: Pick<WorkUnit, 'analyzed_by'>): AnalyzedByMap {
  const raw = unit.analyzed_by;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: AnalyzedByMap = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/** True se l'agente deve (ri)analizzare l'unita. */
export function isAgentDueForUnit(
  unit: Pick<WorkUnit, 'analyzed_by' | 'unit_type'>,
  agentSlug: string,
  now: Date,
  rescanUnchangedDays: number
): boolean {
  const analyzed = readAnalyzedBy(unit);
  // Il fast-track di un commit serve una volta sola: i file cambiati ricompaiono comunque negli slice,
  // il cui hash cambia e che quindi vengono rianalizzati da tutti gli agenti.
  if (unit.unit_type === 'commit_diff') return Object.keys(analyzed).length === 0;
  const last = analyzed[agentSlug];
  if (!last) return true;
  if (rescanUnchangedDays <= 0) return false;
  const lastMs = new Date(last).getTime();
  if (Number.isNaN(lastMs)) return true;
  return now.getTime() - lastMs >= rescanUnchangedDays * DAY_MS;
}

export function dueAgentsForUnit<A extends Pick<Agent, 'slug'>>(
  unit: Pick<WorkUnit, 'analyzed_by' | 'unit_type'>,
  specialists: A[],
  now: Date,
  rescanUnchangedDays: number
): A[] {
  return specialists.filter((a) => isAgentDueForUnit(unit, a.slug, now, rescanUnchangedDays));
}

/** Unita con almeno un agente da eseguire, con l'elenco degli agenti mancanti. */
export function unitsWithPendingWork<U extends Pick<WorkUnit, 'analyzed_by' | 'unit_type' | 'id'>, A extends Pick<Agent, 'slug'>>(
  units: U[],
  specialists: A[],
  now: Date,
  rescanUnchangedDays: number
): { units: U[]; dueByUnitId: Map<string, A[]> } {
  const dueByUnitId = new Map<string, A[]>();
  const pending: U[] = [];
  for (const u of units) {
    const due = dueAgentsForUnit(u, specialists, now, rescanUnchangedDays);
    if (due.length > 0) {
      pending.push(u);
      dueByUnitId.set(u.id, due);
    }
  }
  return { units: pending, dueByUnitId };
}

/**
 * Prossima coppia (unita, agente) per la modalita senza AI Orchestrator: prima i commit, poi le unita
 * mai analizzate, poi le meno recenti; per l'agente vale l'ordine del ciclo.
 */
export function pickNextDeterministicWork<U extends WorkUnit, A extends Agent>(
  units: U[],
  specialists: A[],
  now: Date,
  rescanUnchangedDays: number
): { unit: U; agent: A } | null {
  const sortedAgents = [...specialists].sort((a, b) => a.cycle_order - b.cycle_order);
  const { units: pending, dueByUnitId } = unitsWithPendingWork(units, sortedAgents, now, rescanUnchangedDays);
  if (pending.length === 0) return null;
  const ts = (u: U) => (u.last_analyzed_at ? new Date(u.last_analyzed_at).getTime() : 0);
  pending.sort((a, b) => {
    const ac = a.unit_type === 'commit_diff' ? 0 : 1;
    const bc = b.unit_type === 'commit_diff' ? 0 : 1;
    if (ac !== bc) return ac - bc;
    // Prima completa le unita gia iniziate da qualche agente (finding coerenti sullo stesso codice)
    const ap = Object.keys(readAnalyzedBy(a)).length > 0 ? 0 : 1;
    const bp = Object.keys(readAnalyzedBy(b)).length > 0 ? 0 : 1;
    if (ap !== bp) return ap - bp;
    if (ts(a) !== ts(b)) return ts(a) - ts(b);
    return a.unit_key.localeCompare(b.unit_key);
  });
  const unit = pending[0];
  const agent = dueByUnitId.get(unit.id)?.[0];
  return agent ? { unit, agent } : null;
}
