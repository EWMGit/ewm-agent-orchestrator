import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import { api, getActiveNodeId, type CommercialCase } from '../api/client';
import { Banner, Button, Capsule, EmptyState, Section } from '../ui';

const ROLES = [
  'Coordinamento',
  'Ricerca aziende',
  'Gare e capitolati',
  'CRM e follow-up',
  'Verifica finale',
];

const ROLES_FULL = [
  'Coordinamento commerciale',
  'Ricerca aziende e opportunità',
  'Analisi gare e capitolati',
  'Gestione CRM e follow-up',
  'Verifica finale',
];

function fmtDate(value: string) {
  try {
    return new Date(value).toLocaleString('it-IT', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return value;
  }
}

type CaseFilter = 'all' | 'active' | 'done' | 'blocked';

export function CommercialQueue({showQueue}: {showQueue:boolean}) {
  const [node] = useState(getActiveNodeId);
  const requestId = useRef(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof api.cases>>>();
  const [company, setCompany] = useState('');
  const [evidence, setEvidence] = useState('');
  const [weekly, setWeekly] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [filter, setFilter] = useState<CaseFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);

  async function refresh() {
    if (!node || node !== getActiveNodeId()) return;
    const request = ++requestId.current;
    try {
      const next = await api.cases();
      if (request !== requestId.current) return;
      setData(next);
      setOffline(false);
    } catch {
      if (request === requestId.current) setOffline(true);
    }
  }

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 10_000);
    return () => { ++requestId.current; clearInterval(timer); };
  }, []);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      if(!node || node!==getActiveNodeId()) throw Error('Seleziona di nuovo il nodo commerciale.');
      await fn();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Operazione non riuscita');
    } finally {
      setBusy(false);
    }
  }

  const cases = data?.cases ?? [];
  const filteredCases = cases.filter((item) => {
    if (filter === 'done') return item.step >= 5 && !item.error;
    if (filter === 'blocked') return Boolean(item.error);
    if (filter === 'active') return item.step < 5 && !item.error;
    return true;
  });

  function caseStatus(item: CommercialCase): { label: string; tint: 'green' | 'red' | 'blue' | 'orange' } {
    if (item.error) return { label: `Bloccata (fase ${item.step + 1}/5)`, tint: 'red' };
    if (item.step >= 5) return { label: 'Completata · Da esaminare', tint: 'green' };
    return { label: `Fase ${item.step + 1}/5 · ${ROLES[item.step] ?? 'In corso'}`, tint: 'blue' };
  }

  return (
    <div className="space-y-6">
      {offline && (
        <Banner kind="error">
          Connessione al nodo commerciale interrotta. I dati mostrati potrebbero non essere aggiornati.
        </Banner>
      )}
      {error && <Banner kind="error">{error}</Banner>}

      <Section
        title="Modelli e pausa"
        accessory={
          <div className="flex flex-wrap items-center gap-2">
            {data && (
              <Capsule
                tint={
                  offline ? 'red' : data.paused || data.held || data.power !== 'active' ? 'orange' : 'green'
                }
                dot
                live={!offline && !data.paused && !data.held && data.power === 'active'}
              >
                {offline
                  ? 'Offline'
                  : data.power === 'idle'
                    ? 'Modelli scaricati dalla RAM'
                    : data.power === 'retry'
                      ? 'Verifica modelli in corso · nuovo tentativo'
                      : data.power === 'loading'
                        ? 'Caricamento modelli'
                        : data.power === 'unloading'
                          ? 'Rilascio memoria'
                          : data.paused
                            ? 'In pausa'
                            : 'Attivo'}
              </Capsule>
            )}
            {data && (
              <Button
                variant={data.paused ? 'filled' : 'tinted'}
                tint={data.paused ? 'green' : 'orange'}
                disabled={busy || offline}
                onClick={() => act(data.paused ? api.resume : api.pause)}
                icon={data.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
              >
                {data.paused ? (data.held ? 'Togli pausa manuale' : 'Riprendi e ricarica') : 'Pausa manuale'}
              </Button>
            )}
            <Button
              variant="gray"
              disabled={busy}
              onClick={() => void refresh()}
              icon={<RefreshCw className="size-3.5" />}
              title="Aggiorna"
            >
              Aggiorna
            </Button>
          </div>
        }
        footer="La pausa conserva i risultati salvati. Il passaggio interrotto può essere ripetuto."
      >
        <div className="space-y-5 p-5">
          {!data && !offline && <p role="status">Verifica dei modelli in corso…</p>}
          {data && !data.power && <p>Questo nodo non espone i controlli di memoria.</p>}
          {data?.power && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--fill)] p-3">
              <label className="flex items-center gap-2 w-full font-semibold">
                <input
                  type="checkbox"
                  className="h-6 w-11 cursor-pointer appearance-none rounded-full bg-gray-400 p-0.5 transition-colors checked:bg-emerald-600 before:block before:size-5 before:rounded-full before:bg-white before:shadow before:transition-transform checked:before:translate-x-5 disabled:opacity-50"
                  role="switch"
                  checked={!!data.lm_priority}
                  disabled={busy || offline}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    void act(() => api.lmPriority(enabled));
                  }}
                />
                Priorità a LM Studio
              </label>
              <p className="w-full">
                {data.lm === 'unknown'
                  ? 'Segnale LM Studio assente'
                  : data.lm === 'loaded'
                    ? 'LM Studio ha un modello in memoria'
                    : 'LM Studio senza modello attivo'}
                {data.held
                  ? ' · Agents attende il via libera.'
                  : !data.lm_priority
                    ? ' · Entrambe le IA possono lavorare insieme.'
                    : ''}
              </p>
              <strong>
                {data.resume_at
                  ? 'Ripresa programmata · ' +
                    new Date(data.resume_at).toLocaleString('it-IT', {
                      timeZone: 'Europe/Rome',
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    }) +
                    ' (Roma)'
                  : data.paused
                    ? 'In pausa fino alla ripresa manuale'
                    : 'Pausa temporanea'}
              </strong>
              {([15, 30, 60, 120, 240] as const).map((m) => (
                <Button key={m} disabled={busy || offline} onClick={() => act(() => api.timedPause(m))}>
                  {m < 60 ? m + ' min' : m === 60 ? '1 ora' : m / 60 + ' ore'}
                </Button>
              ))}
              {data.resume_at && (
                <Button disabled={busy || offline} onClick={() => act(api.pause)}>
                  Resta in pausa senza timer
                </Button>
              )}
              <small className="w-full text-label-2">
                Il timer parte dal clic e funziona anche a browser chiuso. Con la priorità attiva, alla scadenza Agents attende che LM Studio liberi il modello.
              </small>
            </div>
          )}
        </div>
      </Section>
      {showQueue && <>
      <Section title="Pipeline commerciale">
        <div className="space-y-5 p-5">
          {/* 4 KPI principali */}
          {data?.stats ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-[var(--fill)] p-3.5">
                <span className="text-[12px] font-medium text-label-2">In lavorazione</span>
                <strong className="mt-1 block text-2xl font-bold text-label">{data.stats.pending}</strong>
              </div>
              <div className="rounded-xl bg-[var(--fill)] p-3.5">
                <span className="text-[12px] font-medium text-label-2">Completate</span>
                <strong className="mt-1 block text-2xl font-bold" style={{ color: 'var(--green)' }}>
                  {data.stats.done}
                </strong>
              </div>
              <div className="rounded-xl bg-[var(--fill)] p-3.5">
                <span className="text-[12px] font-medium text-label-2">Da ricerca autonoma</span>
                <strong className="mt-1 block text-2xl font-bold" style={{ color: 'var(--brand)' }}>
                  {data.stats.automatic}
                </strong>
              </div>
              <div className="rounded-xl bg-[var(--fill)] p-3.5">
                <span className="text-[12px] font-medium text-label-2">Bloccate</span>
                <strong
                  className="mt-1 block text-2xl font-bold"
                  style={{ color: data.stats.blocked > 0 ? 'var(--red)' : 'var(--label)' }}
                >
                  {data.stats.blocked}
                </strong>
              </div>
            </div>
          ) : (
            <p className="text-[13px] text-label-2">Caricamento stato pipeline…</p>
          )}

          {/* Flusso a 5 fasi compatto */}
          <div>
            <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-label-2">
              Come lavora ogni pratica (5 fasi)
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {ROLES.map((role, i) => (
                <div
                  key={role}
                  className="flex items-center gap-2 rounded-xl bg-[var(--fill)] px-3 py-2 text-[12px] text-label"
                  title={ROLES_FULL[i]}
                >
                  <span
                    className="flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                    style={{ background: 'var(--brand)' }}
                  >
                    {i + 1}
                  </span>
                  <span className="truncate font-medium">{role}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Ricerca autonoma GLEIF */}
          {data?.discovery && (
            <div className="flex flex-col gap-3 rounded-xl bg-[var(--fill)] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles className="size-4 shrink-0 text-brand" aria-hidden />
                  <span className="text-[14px] font-semibold text-label">Ricerca autonoma aziende (GLEIF)</span>
                  <Capsule tint={data.discovery.enabled ? 'green' : 'gray'}>
                    {data.discovery.enabled ? 'Attiva' : 'Disattivata'}
                  </Capsule>
                </div>
                <p className="text-[12px] text-label-2">
                  A coda libera analizza altre gare e aziende. Se mancano novità, approfondisce le pratiche concluse.
                </p>
                {data.discovery.outcome && (
                  <p className="text-[12px] font-medium text-label">Ultimo esito: {data.discovery.outcome}</p>
                )}
                {data.discovery.enabled && (
                  <p className="flex items-center gap-1.5 text-[12px] text-label-2">
                    <Clock className="size-3.5 shrink-0" aria-hidden />
                    {data.paused || data.held
                      ? 'In attesa della ripresa del nodo'
                      : Date.parse(data.discovery.next_run) <= Date.now()
                        ? 'Pronta appena coda e risorse sono libere'
                        : `Prossima ricerca: ${fmtDate(data.discovery.next_run)}`}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {data.discovery.enabled && (
                  <Button
                    variant="gray"
                    disabled={busy || offline || data.paused || data.held || Date.parse(data.discovery.next_run) <= Date.now()}
                    onClick={() => act(api.searchNow)}
                    icon={<Search className="size-3.5" />}
                  >
                    Anticipa ora
                  </Button>
                )}
                <Button
                  variant={data.discovery.enabled ? 'tinted' : 'filled'}
                  tint={data.discovery.enabled ? 'orange' : 'brand'}
                  disabled={busy || offline}
                  onClick={() => act(() => api.discovery(!data.discovery?.enabled))}
                >
                  {data.discovery.enabled ? 'Ferma ricerca' : 'Attiva ricerca'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Section>

      {/* Coda pratiche + Form aggiunta */}
      <Section
        title={`Pratiche (${filteredCases.length})`}
        accessory={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-[var(--fill)] p-1 text-[12px]">
              {(
                [
                  ['all', 'Tutte'],
                  ['active', 'In corso'],
                  ['done', 'Completate'],
                  ['blocked', 'Bloccate'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                    filter === id ? 'bg-[var(--surface)] text-label shadow-xs' : 'text-label-2 hover:text-label'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <Button
              variant="filled"
              onClick={() => setShowAddForm((v) => !v)}
              icon={<Plus className="size-3.5" />}
            >
              {showAddForm ? 'Chiudi' : 'Nuova pratica'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4 p-5">
          {showAddForm && (
            <form
              className="space-y-3 rounded-xl bg-[var(--fill)] p-4"
              onSubmit={(e) => {
                e.preventDefault();
                void act(async () => {
                  await api.addCase(company, evidence, weekly);
                  setCompany('');
                  setEvidence('');
                  setWeekly(false);
                  setShowAddForm(false);
                });
              }}
            >
              <div className="grid gap-1">
                <label className="text-[12px] font-semibold text-label">
                  Ragione sociale (inviata al registro GLEIF)
                </label>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  className="field"
                  placeholder="Es. Hera S.p.A., A2A Ambiente S.r.l."
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                />
              </div>
              <div className="grid gap-1">
                <label className="text-[12px] font-semibold text-label">
                  Estratto di gara o contesto (facoltativo, resta sul server)
                </label>
                <textarea
                  rows={3}
                  maxLength={1800}
                  className="field"
                  value={evidence}
                  onChange={(e) => setEvidence(e.target.value)}
                  placeholder="Incolla requisiti, scadenza e riferimento. I link non vengono aperti."
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-[13px] text-label-2">
                  <input type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} />
                  Ripeti ogni 7 giorni con lo stesso estratto
                </label>
                <Button type="submit" variant="filled" disabled={busy || offline || !data}>
                  Aggiungi alla coda
                </Button>
              </div>
            </form>
          )}

          {filteredCases.length === 0 ? (
            <EmptyState title="Nessuna pratica in questa vista">
              {cases.length === 0
                ? 'Clicca "Nuova pratica" oppure attiva la ricerca autonoma per iniziare.'
                : 'Prova a cambiare il filtro in alto per vedere le altre pratiche.'}
            </EmptyState>
          ) : (
            <div className="space-y-3">
              {filteredCases.map((item) => {
                const st = caseStatus(item);
                const isOpen = expandedId === item.id;
                return (
                  <div key={item.id} className="overflow-hidden rounded-xl bg-[var(--fill)]">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : item.id)}
                      className="flex w-full cursor-pointer flex-col gap-2.5 p-4 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          {isOpen ? (
                            <ChevronDown className="size-4 shrink-0 text-label-2" />
                          ) : (
                            <ChevronRight className="size-4 shrink-0 text-label-2" />
                          )}
                          <strong className="truncate text-[15px] text-label">{item.company}</strong>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Capsule tint={st.tint}>{st.label}</Capsule>
                          <span className="text-[12px] text-label-2">{fmtDate(item.updated)}</span>
                        </div>
                      </div>

                      {/* Barra di avanzamento a 5 segmenti */}
                      <div className="grid grid-cols-5 gap-1.5 pl-6">
                        {ROLES.map((role, idx) => {
                          const done = idx < item.step;
                          const isErr = Boolean(item.error) && idx === item.step;
                          const isCurr = !item.error && idx === item.step && item.step < 5;
                          return (
                            <div key={role} className="space-y-1">
                              <div
                                className="h-1.5 rounded-full"
                                style={{
                                  background: done
                                    ? 'var(--green)'
                                    : isErr
                                      ? 'var(--red)'
                                      : isCurr
                                        ? 'var(--brand)'
                                        : 'var(--separator)',
                                }}
                              />
                              <span className="block truncate text-[10px] text-label-2">{role}</span>
                            </div>
                          );
                        })}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="space-y-4 border-t border-[var(--separator)] px-5 py-4">
                        {item.error && (
                          <Banner kind="error">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="flex items-center gap-1.5">
                                <AlertTriangle className="size-4 shrink-0" />
                                {item.error}
                              </span>
                              {item.attempts >= 3 ? (
                                <Button
                                  variant="tinted"
                                  tint="red"
                                  disabled={busy}
                                  onClick={() => act(() => api.editCase(item.id, 'retry'))}
                                  icon={<RotateCcw className="size-3.5" />}
                                >
                                  Riprova passaggio
                                </Button>
                              ) : (
                                <span className="text-[12px]">Nuovo tentativo dopo {fmtDate(item.due)}</span>
                              )}
                            </div>
                          </Banner>
                        )}

                        {item.evidence && (
                          <div className="rounded-lg bg-[var(--surface)] p-3">
                            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-label-2">
                              Contesto / Estratto inserito
                            </p>
                            <p className="whitespace-pre-wrap break-words text-[13px] text-label">{item.evidence}</p>
                          </div>
                        )}

                        {item.notes.length === 0 ? (
                          <p className="text-[13px] text-label-2">
                            Nessun passaggio ancora completato per questa pratica.
                          </p>
                        ) : (
                          <div className="space-y-3">
                            {item.notes.map((note, i) => (
                              <div key={i} className="rounded-lg bg-[var(--surface)] p-3.5">
                                <div className="mb-1.5 flex items-center gap-2">
                                  <CheckCircle2 className="size-4 shrink-0" style={{ color: 'var(--green)' }} />
                                  <strong className="text-[13px] text-label">
                                    {i + 1}. {ROLES_FULL[i] ?? `Fase ${i + 1}`}
                                  </strong>
                                </div>
                                <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-label-2">
                                  {note}
                                </p>
                                {i === 1 && (
                                  <div className="mt-2.5 border-t border-[var(--separator)] pt-2">
                                    {item.sources.length > 0 ? (
                                      <div className="space-y-1">
                                        {item.sources.map((s) => (
                                          <a
                                            key={s.url}
                                            className="flex items-center gap-1.5 text-[12px] font-medium text-brand hover:underline"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            href={s.url}
                                          >
                                            <ExternalLink className="size-3 shrink-0" />
                                            <span>
                                              {s.title}
                                              {s.description ? ` · ${s.description}` : ''}
                                            </span>
                                          </a>
                                        ))}
                                      </div>
                                    ) : (
                                      <p className="text-[12px] text-label-2">
                                        Nessun risultato GLEIF (il registro include solo aziende con codice LEI).
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {item.weekly && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator)] pt-3 text-[12px] text-label-2">
                            <span>
                              Ripetizione settimanale attiva
                              {item.step >= 5 ? ` · Prossima verifica dal ${fmtDate(item.due)}` : ''}
                            </span>
                            <Button
                              variant="gray"
                              disabled={busy}
                              onClick={() => act(() => api.editCase(item.id, 'stop'))}
                            >
                              Disattiva ripetizione
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Section>
      </>}
    </div>
  );
}
