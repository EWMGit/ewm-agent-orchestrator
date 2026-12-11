import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  Clock,
  Compass,
  PlayCircle,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  Mission,
  OrchestratorDirective,
  OrchestratorPlan,
  OrchestratorTask,
} from '../types';

function formatDateTime(iso: string | null): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function OrchestratorPage() {
  const [missions, setMissions] = useState<Mission[]>([]);
  const [selectedMissionId, setSelectedMissionId] = useState('');
  const [directives, setDirectives] = useState<OrchestratorDirective[]>([]);
  const [plans, setPlans] = useState<OrchestratorPlan[]>([]);
  const [tasks, setTasks] = useState<OrchestratorTask[]>([]);

  const [directiveText, setDirectiveText] = useState('');
  const [priority, setPriority] = useState<'high' | 'normal'>('high');
  const [clearQueueOnSave, setClearQueueOnSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadMissions() {
    try {
      const res = await api.getMissions();
      setMissions(res.missions);
      if (!selectedMissionId && res.missions[0]) {
        setSelectedMissionId(res.missions[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore caricamento missioni');
    }
  }

  async function loadOverview(missionId: string) {
    if (!missionId) return;
    try {
      const res = await api.getOrchestratorOverview(missionId);
      setDirectives(res.directives);
      setPlans(res.plans);
      setTasks(res.tasks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore caricamento stato AI Orchestrator');
    }
  }

  useEffect(() => {
    void loadMissions();
  }, []);

  useEffect(() => {
    if (!selectedMissionId) return;
    void loadOverview(selectedMissionId);
    const t = setInterval(() => void loadOverview(selectedMissionId), 10_000);
    return () => clearInterval(t);
  }, [selectedMissionId]);

  const latestPlan = plans[0] ?? null;
  const queuedCount = tasks.filter((t) => t.status === 'queued').length;
  const runningTask = tasks.find((t) => t.status === 'running') ?? null;

  async function handleAddDirective(e: FormEvent) {
    e.preventDefault();
    if (!selectedMissionId || directiveText.trim().length < 4) return;
    if (clearQueueOnSave && queuedCount > 0) {
      const ok = confirm(
        `Vuoi davvero svuotare i ${queuedCount} task attualmente in coda e prenotare una ripianificazione al termine del run corrente?`
      );
      if (!ok) return;
    }

    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await api.createDirective({
        mission_id: selectedMissionId,
        directive_text: directiveText.trim(),
        priority,
        replan_now: clearQueueOnSave,
        cancel_pending_queue: clearQueueOnSave,
      });
      setDirectiveText('');
      setNotice(
        clearQueueOnSave
          ? 'Direttiva salvata e coda pendente svuotata: l\'AI Orchestrator generera il nuovo piano appena termina l\'esecuzione corrente.'
          : 'Direttiva salvata: sara applicata dal prossimo ciclo di pianificazione senza interrompere i task gia in coda.'
      );
      await loadOverview(selectedMissionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossibile salvare la direttiva');
    } finally {
      setBusy(false);
    }
  }

  async function handleReplanNextTurn() {
    if (!selectedMissionId) return;
    if (queuedCount > 0) {
      const ok = confirm(
        `Ci sono ${queuedCount} task ancora in coda: vuoi annullarli e prenotare un nuovo piano al termine del run in corso?`
      );
      if (!ok) return;
    }

    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await api.replanOrchestrator(selectedMissionId, true);
      setNotice(
        'Ripianificazione prenotata: l\'AI Orchestrator generera il nuovo piano appena termina l\'esecuzione corrente.'
      );
      await loadOverview(selectedMissionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore richiesta ripianificazione');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleDirective(d: OrchestratorDirective) {
    setError(null);
    try {
      await api.updateDirective(d.id, { active: !d.active });
      await loadOverview(selectedMissionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore aggiornamento direttiva');
    }
  }

  async function handleDeleteDirective(d: OrchestratorDirective) {
    if (!confirm(`Eliminare definitivamente questa direttiva?\n\n"${d.directive_text.slice(0, 120)}"`)) {
      return;
    }
    setError(null);
    try {
      await api.deleteDirective(d.id);
      await loadOverview(selectedMissionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore eliminazione direttiva');
    }
  }

  async function handleCancelTask(t: OrchestratorTask) {
    if (!confirm(`Saltare il task in coda "${t.title}"?`)) return;
    setError(null);
    try {
      await api.cancelTask(t.id);
      await loadOverview(selectedMissionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore annullamento task');
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/30 bg-gradient-to-r from-violet-950/50 via-slate-900/90 to-slate-900/90 p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/20 border border-violet-500/40 text-violet-300">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">AI Orchestrator (Tech Lead AI)</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Decide autonomamente strategia, priorita e brief operativi mirati per ogni subagente in base alle tue direttive, ai commit e ai finding scoperti.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="orch-mission-select" className="sr-only">
            Seleziona missione
          </label>
          <select
            id="orch-mission-select"
            value={selectedMissionId}
            onChange={(e) => setSelectedMissionId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
          >
            {missions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <button
            onClick={handleReplanNextTurn}
            disabled={busy || !selectedMissionId}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white transition cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            Ripianifica al Prossimo Turno
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-white text-[11px] cursor-pointer"
          >
            Chiudi
          </button>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {notice}
        </div>
      )}

      {/* Direttive Utente + Ultimo Piano Strategico */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Direttive all'AI Orchestrator */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">Direttive all&apos;AI Orchestrator</h3>
          </div>

          <form onSubmit={handleAddDirective} className="space-y-2.5">
            <div>
              <label
                htmlFor="directive-input"
                className="block text-[11px] font-medium text-slate-300 mb-1"
              >
                Nuova direttiva strategica (in italiano)
              </label>
              <textarea
                id="directive-input"
                rows={3}
                value={directiveText}
                onChange={(e) => setDirectiveText(e.target.value)}
                placeholder='Es. "Concentrati sui flussi dei citizen-tickets, controlla le policy RLS mancanti su citizen_addresses e cerca query lente Supabase..."'
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={clearQueueOnSave}
                onChange={(e) => setClearQueueOnSave(e.target.checked)}
              />
              Svuota i {queuedCount} task gia in coda e ripianifica al termine del run corrente
            </label>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <label htmlFor="directive-priority" className="text-[11px] text-slate-400">
                  Priorita:
                </label>
                <select
                  id="directive-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'high' | 'normal')}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="high">Alta</option>
                  <option value="normal">Normale</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={busy || directiveText.trim().length < 4}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                {clearQueueOnSave ? 'Salva & Ripianifica' : 'Salva Direttiva'}
              </button>
            </div>
          </form>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            {directives.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nessuna direttiva attiva: l&apos;AI Orchestrator sceglie autonomamente le aree piu critiche.
              </p>
            ) : (
              directives.map((d) => (
                <div
                  key={d.id}
                  className={`rounded-lg border p-3 text-xs ${
                    d.active
                      ? 'border-violet-500/30 bg-violet-500/5 text-slate-200'
                      : 'border-slate-800 bg-slate-950/40 text-slate-500'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="leading-relaxed">{d.directive_text}</p>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => void handleToggleDirective(d)}
                        className={`rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                          d.active
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {d.active ? 'ON' : 'OFF'}
                      </button>
                      <button
                        onClick={() => void handleDeleteDirective(d)}
                        className="rounded p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                        title="Elimina direttiva"
                        aria-label="Elimina direttiva"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Ultimo Piano Strategico */}
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-violet-400" />
              <h3 className="text-sm font-semibold text-white">Ultimo Piano Strategico Deciso dall&apos;IA</h3>
            </div>
            {latestPlan && (
              <span className="font-mono text-[11px] text-slate-400">
                {formatDateTime(latestPlan.created_at)}
                {latestPlan.tokens_per_sec ? ` • ${latestPlan.tokens_per_sec.toFixed(1)} tok/s` : ''}
              </span>
            )}
          </div>

          {!latestPlan ? (
            <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/50 p-6 text-center text-xs text-slate-400">
              L&apos;AI Orchestrator generera il suo primo piano strategico appena la coda e vuota o prenoti una ripianificazione.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border border-violet-500/25 bg-slate-950/80 p-4 text-sm text-slate-200 leading-relaxed">
                {latestPlan.strategic_summary}
              </div>

              {Array.isArray(latestPlan.focus_areas_json) && latestPlan.focus_areas_json.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400 mr-1">Focus batch:</span>
                  {latestPlan.focus_areas_json.map((area, i) => (
                    <span
                      key={i}
                      className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-[11px] text-violet-200"
                    >
                      {area}
                    </span>
                  ))}
                </div>
              )}

              {plans.length > 1 && (
                <div className="pt-2 border-t border-slate-800">
                  <div className="text-[11px] font-medium text-slate-400 mb-2">
                    Piani precedenti ({plans.length - 1})
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {plans.slice(1).map((p) => (
                      <div
                        key={p.id}
                        className="rounded-lg bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400 flex items-start justify-between gap-3"
                      >
                        <span className="line-clamp-2">{p.strategic_summary}</span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-500">
                          {formatDateTime(p.created_at)} ({p.tasks_created} task)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Coda Dinamica dei Task con Brief mirati */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <PlayCircle className="h-4 w-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">
              Coda Dinamica Task Assegnati ai Subagenti
            </h3>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono">
            {runningTask && (
              <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-emerald-300">
                1 in esecuzione
              </span>
            )}
            <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-slate-300">
              {queuedCount} in coda
            </span>
          </div>
        </div>

        <div className="divide-y divide-slate-800/70">
          {tasks.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Nessun task pianificato finora.
            </div>
          ) : (
            tasks.map((t) => (
              <div key={t.id} className="p-4 hover:bg-slate-800/20 transition space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {t.status === 'running' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        IN CORSO
                      </span>
                    )}
                    {t.status === 'queued' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/15 border border-cyan-500/30 px-2 py-0.5 text-[10px] font-semibold text-cyan-300">
                        <Clock className="h-3 w-3" /> IN CODA (P{t.priority})
                      </span>
                    )}
                    {t.status === 'completed' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" /> COMPLETATO
                      </span>
                    )}
                    {(t.status === 'failed' || t.status === 'cancelled') && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-300">
                        <XCircle className="h-3 w-3" /> {t.status.toUpperCase()}
                      </span>
                    )}

                    <span className="rounded bg-violet-500/15 border border-violet-500/30 px-2 py-0.5 text-[11px] font-medium text-violet-200">
                      {t.cycle_order ? `${t.cycle_order}. ` : ''}
                      {t.agent_name ?? t.agent_slug}
                    </span>

                    <span className="font-mono text-[11px] text-slate-400">
                      → {t.unit_title ?? t.unit_key ?? '-'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-slate-500">
                      {formatDateTime(t.created_at)}
                    </span>
                    {t.status === 'queued' && (
                      <button
                        onClick={() => void handleCancelTask(t)}
                        className="rounded border border-slate-700 bg-slate-800 hover:bg-rose-500/20 hover:text-rose-300 px-2 py-0.5 text-[10px] text-slate-300 cursor-pointer"
                      >
                        Salta
                      </button>
                    )}
                  </div>
                </div>

                <div className="text-sm font-medium text-white">{t.title}</div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300 leading-relaxed">
                  <span className="font-semibold text-violet-300">Brief AI Orchestrator: </span>
                  {t.brief}
                </div>

                {t.rationale && (
                  <div className="text-[11px] text-slate-400">
                    <span className="text-slate-500">Motivazione:</span> {t.rationale}
                  </div>
                )}

                {t.result_summary && (
                  <div className="text-[11px] text-emerald-300/90 font-mono">
                    Esito: {t.result_summary}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
