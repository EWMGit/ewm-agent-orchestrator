import { useEffect, useState, type FormEvent } from 'react';
import { ArrowUp, ListChecks, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type {
  Mission,
  OrchestratorDirective,
  OrchestratorPlan,
  OrchestratorTask,
} from '../types';
import {
  Banner,
  Button,
  Capsule,
  EmptyState,
  PageHeader,
  Section,
  Segmented,
  Switch,
  cx,
  formatDateTime,
  type Tint,
} from '../ui';

const taskStatus: Record<OrchestratorTask['status'], { label: string; tint: Tint }> = {
  running: { label: 'In corso', tint: 'green' },
  queued: { label: 'In coda', tint: 'blue' },
  completed: { label: 'Completato', tint: 'gray' },
  failed: { label: 'Fallito', tint: 'red' },
  cancelled: { label: 'Saltato', tint: 'orange' },
};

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
          ? 'Direttiva salvata e coda svuotata. Il nuovo piano arriva appena termina il run in corso.'
          : 'Direttiva salvata. Verrà applicata dal prossimo ciclo di pianificazione, senza toccare i task già in coda.'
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
      setNotice('Ripianificazione prenotata. Il nuovo piano arriva appena termina il run in corso.');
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
    <div className="space-y-8">
      <PageHeader
        title="AI Orchestrator"
        subtitle="Il tech lead artificiale: legge direttive, commit e finding, poi decide priorità e brief per ogni subagente."
        actions={
          <>
            <label htmlFor="orch-mission-select" className="sr-only">
              Seleziona missione
            </label>
            <select
              id="orch-mission-select"
              value={selectedMissionId}
              onChange={(e) => setSelectedMissionId(e.target.value)}
              className="field !w-auto min-w-[180px]"
            >
              {missions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <Button
              variant="filled"
              tint="purple"
              onClick={handleReplanNextTurn}
              disabled={busy || !selectedMissionId}
              icon={<RefreshCw className={cx('h-3.5 w-3.5', busy && 'animate-spin')} />}
            >
              Ripianifica al prossimo turno
            </Button>
          </>
        }
      />

      {(error || notice) && (
        <div className="space-y-3">
          {error && (
            <Banner kind="error" onClose={() => setError(null)}>
              {error}
            </Banner>
          )}
          {notice && (
            <Banner kind="success" onClose={() => setNotice(null)}>
              {notice}
            </Banner>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Piano corrente */}
        <div className="space-y-8 lg:col-span-7">
          <Section
            title="Piano attuale"
            accessory={
              latestPlan && (
                <span className="text-[12px] text-label-2 tabular">
                  {formatDateTime(latestPlan.created_at)}
                  {latestPlan.tokens_per_sec ? `, ${latestPlan.tokens_per_sec.toFixed(1)} tok/s` : ''}
                </span>
              )
            }
          >
            {!latestPlan ? (
              <EmptyState icon={<Sparkles className="h-8 w-8" />} title="Ancora nessun piano">
                Il primo piano arriva quando la coda si svuota, oppure quando prenoti una ripianificazione.
              </EmptyState>
            ) : (
              <div className="p-5">
                <p className="text-[17px] leading-[1.55] text-label">{latestPlan.strategic_summary}</p>
                {Array.isArray(latestPlan.focus_areas_json) && latestPlan.focus_areas_json.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {latestPlan.focus_areas_json.map((area, i) => (
                      <Capsule key={i} tint="purple">
                        {area}
                      </Capsule>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Section>

          {plans.length > 1 && (
            <Section title={`Piani precedenti (${plans.length - 1})`}>
              <div className="rows-inset scroll-soft max-h-56 overflow-y-auto">
                {plans.slice(1).map((p) => (
                  <div key={p.id} className="flex items-start justify-between gap-4 px-4 py-3">
                    <span className="line-clamp-2 text-[14px] text-label">{p.strategic_summary}</span>
                    <span className="shrink-0 text-right text-[12px] text-label-2 tabular">
                      {formatDateTime(p.created_at)}
                      <br />
                      {p.tasks_created} task
                    </span>
                  </div>
                ))}
              </div>
            </Section>
          )}
        </div>

        {/* Direttive */}
        <div className="space-y-8 lg:col-span-5">
          <Section
            title="Nuova direttiva"
            footer={
              clearQueueOnSave
                ? `I ${queuedCount} task in coda verranno annullati e il piano rifatto dopo il run in corso.`
                : 'La direttiva entra nel prossimo ciclo di pianificazione.'
            }
          >
            <form onSubmit={handleAddDirective}>
              <label htmlFor="directive-input" className="sr-only">
                Nuova direttiva strategica
              </label>
              <textarea
                id="directive-input"
                rows={4}
                value={directiveText}
                onChange={(e) => setDirectiveText(e.target.value)}
                placeholder="Per esempio: concentrati sui flussi dei citizen-tickets e controlla le policy RLS mancanti su citizen_addresses."
                className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] leading-relaxed text-label outline-none placeholder:text-label-3"
              />
              <div className="rows-inset">
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span id="directive-priority-label" className="text-[15px] text-label">
                    Priorità
                  </span>
                  <Segmented
                    label="Priorità"
                    size="sm"
                    value={priority}
                    onChange={setPriority}
                    options={[
                      { value: 'high', label: 'Alta' },
                      { value: 'normal', label: 'Normale' },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span className="text-[15px] text-label">Svuota la coda e ripianifica</span>
                  <Switch
                    label="Svuota la coda e ripianifica"
                    checked={clearQueueOnSave}
                    onChange={setClearQueueOnSave}
                  />
                </div>
                <div className="flex justify-end px-4 py-2.5">
                  <Button
                    type="submit"
                    variant="filled"
                    tint="blue"
                    disabled={busy || directiveText.trim().length < 4}
                    icon={<ArrowUp className="h-3.5 w-3.5" strokeWidth={2.6} />}
                  >
                    {clearQueueOnSave ? 'Salva e ripianifica' : 'Salva direttiva'}
                  </Button>
                </div>
              </div>
            </form>
          </Section>

          <Section title="Direttive">
            {directives.length === 0 ? (
              <p className="px-4 py-4 text-[14px] text-label-2">
                Nessuna direttiva. L’orchestrator sceglie da solo le aree più critiche.
              </p>
            ) : (
              <div className="rows-inset">
                {directives.map((d) => (
                  <div key={d.id} className="flex items-start gap-3 px-4 py-3">
                    <p className={cx('min-w-0 flex-1 text-[14px] leading-relaxed', d.active ? 'text-label' : 'text-label-3')}>
                      {d.directive_text}
                    </p>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleDeleteDirective(d)}
                        className="cursor-pointer rounded-full p-1.5 text-label-3 transition hover:bg-fill hover:text-[var(--red)]"
                        title="Elimina direttiva"
                        aria-label="Elimina direttiva"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <Switch
                        label={d.active ? 'Disattiva direttiva' : 'Attiva direttiva'}
                        checked={d.active}
                        onChange={() => void handleToggleDirective(d)}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      </div>

      {/* Coda dei task */}
      <Section
        title="Coda dei task"
        accessory={
          <div className="flex items-center gap-1.5">
            {runningTask && (
              <Capsule tint="green" dot live>
                1 in corso
              </Capsule>
            )}
            <Capsule tint="gray">{queuedCount} in coda</Capsule>
          </div>
        }
      >
        {tasks.length === 0 ? (
          <EmptyState icon={<ListChecks className="h-8 w-8" />} title="Nessun task pianificato">
            Quando l’orchestrator produce un piano, i task assegnati ai subagenti appaiono qui.
          </EmptyState>
        ) : (
          <div className="rows-inset">
            {tasks.map((t) => {
              const s = taskStatus[t.status];
              return (
                <article key={t.id} className={cx('px-5 py-4', t.status === 'completed' && 'opacity-80')}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Capsule tint={s.tint} dot={t.status === 'running'} live={t.status === 'running'}>
                        {s.label}
                        {t.status === 'queued' ? `, P${t.priority}` : ''}
                      </Capsule>
                      <span className="text-[13px] font-medium text-label">
                        {t.cycle_order ? `${t.cycle_order}. ` : ''}
                        {t.agent_name ?? t.agent_slug}
                      </span>
                      <span className="text-[13px] text-label-2">su {t.unit_title ?? t.unit_key ?? '–'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] text-label-3 tabular">{formatDateTime(t.created_at)}</span>
                      {t.status === 'queued' && (
                        <Button variant="destructive" size="sm" onClick={() => void handleCancelTask(t)}>
                          Salta
                        </Button>
                      )}
                    </div>
                  </div>

                  <h3 className="mt-2 text-[16px] font-semibold tracking-[-0.01em] text-label">{t.title}</h3>
                  <p className="mt-1.5 max-w-[80ch] text-[14px] leading-relaxed text-label">{t.brief}</p>

                  {t.rationale && (
                    <p className="mt-2 max-w-[80ch] text-[13px] leading-relaxed text-label-2">Perché: {t.rationale}</p>
                  )}

                  {t.result_summary && (
                    <p
                      className="mt-3 rounded-[10px] px-3 py-2 text-[13px] leading-relaxed text-label"
                      style={{ background: 'color-mix(in srgb, var(--green) 10%, transparent)' }}
                    >
                      Esito: {t.result_summary}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}
