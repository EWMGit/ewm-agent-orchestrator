import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Button, Banner } from '../ui';
const stages = {
  qualified: 'Qualificata',
  contacted: 'Contattata',
  meeting: 'Appuntamento',
  offer: 'Offerta',
  won: 'Vinta',
  lost: 'Persa',
  reset: 'Esito ritirato',
};
type Stage = keyof typeof stages;
type Case = {
  id: string;
  company: string;
  notice?: string;
  award?: string;
  created: string;
  decision: string;
  stage?: Stage;
  amount?: string;
  revision?: number;
  reason?: string;
  recorded?: string;
};
type Period = {
  companies: number;
  total: number;
  finished: number;
  clean: number;
  flagged: number;
  tenders: number;
};
type Report = {
  capacity?:{model:string;cpu:string;logical:number;context:number;ramMiB:number;diskMiB:number;checked:string;
    installed:{name:string;mib:number;quantization:string}[]; running:{name:string;mib:number;vramMiB:number}[]};
  modelTests?:{model:string;suite:string;runs:number;points:number;total:number;misplaced:number;failed:number;median:number|null}[];
  localModels?:{model:string;runs:number;tokens_per_second:number|null}[];
  replayReasons?:{sample:string;reason:string;before:number;after:number}[];
  historicalReplay?:{sample:string;passes:number;last_attempt:string|null;retrying:number;total:number;completed:number;failed:number;clean:number;flagged:number}[];
  at: string;
  days: number;
  current: Period | null;
  previous: Period | null;
  outcomes: { stage: Stage; n: number; priced: number; value: number | null }[];
  conversion: number | null;
  conversions: { source: string; won: number; closed: number }[];
  losses: { reason: string; n: number }[];
  quality: { approved: number; rejected: number };
  sources: { source: string; total: number; finished: number; clean: number }[];
  issues: { issue: string; n: number }[];
  runs: {
    role: string;
    n: number;
    failed: number;
    median: number;
    p95: number;
    speed: number | null;
    tokens: number;
  }[];
  queue: {
    ready: number;
    stuck: number;
    tasks: number;
    blocked: number;
    pending: number;
    last_run: string | null;
  };
  host: { cores: number; load: number; total: number; free: number; rss: number };
  suggestions: string[];
  history: { created: string; conversion: number | null; suggestions: string[] }[];
};
const box = 'rounded-xl bg-[var(--fill)] p-4 space-y-3 break-words';
const euro = (n: number | null) =>
  n === null ? '—' : n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const date = (v: string) => new Date(v).toLocaleString('it-IT', { timeZone: 'Europe/Rome' });
const pct = (n: number | null) => (n === null ? '—' : n.toLocaleString('it-IT') + '%');
const rate = (p: Period | null) => p && p.clean+p.flagged ? pct(Math.round(1000*p.clean/(p.clean+p.flagged))/10) : '—';
function Stat({ name, value, sub }: { name: string; value: string | number; sub: string }) {
  return (
    <div className={box}>
      <p>{name}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      <small>{sub}</small>
    </div>
  );
}
type Act = (p: Record<string, unknown>) => Promise<boolean>;
export function Results({ act, busy }: { act: Act; busy: boolean }) {
  const [days, range] = useState(30),
    [r, set] = useState<Report>(),
    [err, error] = useState(''),
    [revision, refresh] = useState(0),
    [cost, price] = useState(''),
    [strategy, edit] = useState(''),
    [q, search] = useState(''),
    [query, filter] = useState(''),
    [cases, list] = useState<Case[]>([]),
    [id, choose] = useState('');
  useEffect(() => {
    let alive = true;
    set(undefined);
    error('');
    api
      .office<Report>({ action: 'results', days })
      .then((x) => {
        if (alive) set(x);
      })
      .catch(() => {
        if (alive) error('Rapporto non disponibile sul nodo. Riprova.');
      });
    return () => {
      alive = false;
    };
  }, [days, revision]);
  useEffect(() => {
    let alive = true;
    list([]);
    api
      .office<Case[]>({ action: 'resultCases', q: query })
      .then((x) => {
        if (alive) list(x);
      })
      .catch(() => {
        if (alive) error('Ricerca pratiche non riuscita.');
      });
    return () => {
      alive = false;
    };
  }, [query, revision]);
  const selected = cases.find((c) => c.id === id);
  const outcome = (stage: Stage) => r?.outcomes.find((x) => x.stage === stage);
  const won = outcome('won'),
    lost = outcome('lost');
  const open = r?.outcomes.filter((x) => !['won', 'lost'].includes(x.stage)) ?? [];
  const priced = open.reduce((n, x) => n + x.priced, 0);
  const calc = Number(cost);
  const metrics: [keyof Period, string][] = [
    ['companies', 'Nomi aziendali distinti'],
    ['total', 'Pratiche avviate'],
    ['finished', 'Analisi concluse'],
    ['clean', 'Senza rilievi'],
    ['flagged', 'Con rilievi'],
    ['tenders', 'Gare analizzate'],
  ];
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {[7, 30, 90].map((n) => (
          <Button
            key={n}
            variant={days === n ? 'filled' : 'gray'}
            onClick={() => {
              range(n);
              price('');
            }}
          >
            {n} giorni
          </Button>
        ))}
        <Button onClick={() => refresh((x) => x + 1)}>Ricalcola</Button>
      </div>
      {err && <Banner kind="error">{err}</Banner>}
      {!r && !err && <p>Calcolo del rapporto…</p>}
      {r && (
        <>
          <p>Aggiornato il {date(r.at)} · ora di Roma. Il trattino indica un dato non disponibile.</p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              name="Conversione"
              value={pct(r.conversion)}
              sub={(won?.n ?? 0) + ' vinte su ' + ((won?.n ?? 0) + (lost?.n ?? 0)) + ' chiuse'}
            />
            <Stat
              name="Valore vinto"
              value={euro(won?.value ?? null)}
              sub={(won?.priced ?? 0) + ' importi su ' + (won?.n ?? 0) + ' vinte'}
            />
            <Stat
              name="Valore aperto"
              value={euro(priced ? open.reduce((n, x) => n + (x.value ?? 0), 0) : null)}
              sub={priced + ' importi su ' + open.reduce((n, x) => n + x.n, 0) + ' aperte'}
            />
            <Stat
              name="Senza rilievi sulle valutate"
              value={rate(r.current)}
              sub={'Periodo precedente · ' + rate(r.previous)}
            />
          </div>
          <div className={box}>
            <strong>Esiti confermati in Agents</strong>
            <p>
              Conta l’ultimo esito per opportunità registrato nel periodo. Le bozze, i punteggi e le modifiche
              dirette nel CRM non alimentano questi valori.
            </p>
            {!r.outcomes.length && <p>Nessun esito registrato nel periodo.</p>}
            {r.outcomes.map((x) => (
              <p key={x.stage}>
                {stages[x.stage]} · {x.n} · {euro(x.value)}
              </p>
            ))}
            {r.conversions.map((x) => (
              <p key={x.source}>
                {x.source} · {x.won}/{x.closed} vinte · {pct(Math.round((1000 * x.won) / x.closed) / 10)}
              </p>
            ))}
            {r.losses.map((x) => (
              <p key={x.reason}>
                Perse · {x.n} × {x.reason}
              </p>
            ))}
            <details>
              <summary className="cursor-pointer">Stima dei costi</summary>
              <label>
                Spesa totale del reparto nel periodo (€)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="field"
                  placeholder="Inserisci la spesa effettiva"
                  value={cost}
                  onChange={(e) => price(e.target.value)}
                />
              </label>
              <small>Calcolo locale, importo non salvato.</small>
              {cost && calc >= 0 && (
                <p>
                  Per analisi conclusa · {euro(r.current?.finished ? calc / r.current.finished : null)} · Per
                  trattativa vinta · {euro(won?.n ? calc / won.n : null)}
                </p>
              )}
            </details>
          </div>
          <details className={box}>
            <summary className="cursor-pointer font-semibold">Registra o correggi un esito</summary>
            <p>
              Solo registro interno. I riesami avviati dalla fase 6 condividono l’esito. Per i casi precedenti
              verifica eventuali duplicati.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                choose('');
                filter(q.trim());
              }}
              className="flex gap-2"
            >
              <input
                maxLength={180}
                className="field"
                value={q}
                placeholder="Azienda, codice gara o ID pratica"
                onChange={(e) => search(e.target.value)}
              />
              <Button type="submit">Cerca</Button>
            </form>
            <select value={id} className="field" onChange={(e) => choose(e.target.value)}>
              <option value="">Seleziona pratica conclusa · {cases.length} risultati su massimo 50</option>
              {cases.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.company} · {x.notice || x.award || date(x.created)} ·{' '}
                  {x.stage ? stages[x.stage] : 'senza esito'} · {x.id.slice(0, 8)}
                </option>
              ))}
            </select>
            {selected && (
              <form
                key={id}
                className="grid gap-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  if (
                    await act({
                      action: 'outcome',
                      id,
                      revision: selected.revision ?? 0,
                      stage: f.get('stage'),
                      amount: f.get('amount') ? Number(f.get('amount')) : null,
                      reason: f.get('reason'),
                    })
                  ) {
                    choose('');
                    refresh((n) => n + 1);
                  }
                }}
              >
                <strong>
                  {selected.company} · {selected.notice || selected.award || selected.id}
                </strong>
                {selected.recorded && (
                  <p>
                    {date(selected.recorded)} · {selected.reason}
                  </p>
                )}
                <label>
                  Esito verificato
                  <select className="field" required name="stage" defaultValue="">
                    <option disabled value="">
                      Seleziona…
                    </option>
                    {Object.entries(stages).map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Valore in euro, se noto
                  <input
                    type="number"
                    className="field"
                    name="amount"
                    min="0"
                    max="99999999999"
                    step=".01"
                    defaultValue={selected.amount ?? ''}
                  />
                </label>
                <label>
                  Riscontro o motivo di perdita
                  <textarea name="reason" className="field" required minLength={3} maxLength={350} />
                </label>
                <Button type="submit" disabled={busy}>
                  Conferma esito interno
                </Button>
              </form>
            )}
          </details>
          <div className="grid gap-3 lg:grid-cols-2">
            <div className={box}>
              <strong>Qualità delle analisi</strong>
              <p>
                Pratiche create nel periodo, incluso ogni riesame. Seconda colonna per il periodo precedente.
              </p>
              {metrics.map(([k, label]) => (
                <div key={k} className="grid grid-cols-[1fr_60px_60px] gap-2 tabular-nums">
                  <span>{label}</span>
                  <b>{r.current?.[k] ?? 0}</b>
                  <span>{r.previous?.[k] ?? 0}</span>
                </div>
              ))}
              <p>
                Bozze valutate nel periodo · {r.quality.approved} approvate internamente ·{' '}
                {r.quality.rejected} respinte
              </p>
              {r.issues.map((i) => (
                <p key={i.issue}>
                  {i.n} × {i.issue}
                </p>
              ))}
            </div>
            <div className={box}>
              <strong>Fonti · pratiche senza rilievi sulle concluse</strong>
              {r.sources.map((x) => (
                <div key={x.source}>
                  <p>
                    {x.source} · {x.clean}/{x.finished} · {x.total} avviate
                  </p>
                  {x.finished > 0 && <progress className="w-full" value={x.clean} max={x.finished} />}
                </div>
              ))}
              <p>Le pratiche storiche prive di valutazione rientrano solo nel totale delle concluse.</p>
            </div>
          </div>
          <div className={box}>
            {!!r.historicalReplay?.length && <div>
              <strong>Riesame del 14 dicembre · confronto sulle stesse fonti</strong>
              {r.historicalReplay.map(x=><p key={x.sample}>
                {x.sample==='review'?'Pratiche inizialmente bloccate':'Controlli inizialmente senza rilievi'} ·
                {' '}{x.completed}/{x.total} concluse · {x.clean} senza rilievi · {x.flagged} con rilievi · {x.failed} bloccate dopo tre errori
                <br/>{x.passes}/{5*x.total} passaggi · {x.retrying} in attesa di riprova
                {x.last_attempt && ' · Ultimo tentativo '+new Date(x.last_attempt).toLocaleString('it-IT',{timeZone:'Europe/Rome'})+' (Roma)'}
              </p>)}
              {!!r.replayReasons?.length && <details><summary>Motivi prima e dopo sulle sole pratiche concluse</summary>
                {r.replayReasons.map(v=><p key={v.sample+v.reason}>{v.sample==='review'?'Pratiche':'Controlli'} · {v.reason} · {v.before} → {v.after}</p>)}
                <small>Una pratica può avere più motivi.</small>
              </details>}
              <small>Il riesame storico non autorizza contatti e non aggiorna le schede originali.</small>
            </div>}
            {!!r.modelTests?.length && <div>
              <strong>Confronto locale · incontri simulati</strong>
              {r.modelTests.map(x=><p key={x.model+x.suite}>{x.model} · {x.runs}/5 incontri ·
                {' '}{x.points}/{x.total} frasi classificate correttamente · {x.misplaced} nel gruppo errato ·
                {' '}{x.failed} prove fallite · mediana {x.median??'—'} s</p>)}
              <small>Il tempo comprende l’eventuale caricamento del modello. Nessun cambio automatico.</small>
            </div>}
            <strong>Prestazioni del nodo</strong>
            {r.capacity && <details>
              <summary>IA locale · {r.capacity.model} · {r.capacity.context} token</summary>
              <p>{r.capacity.cpu} · {r.capacity.logical} processori logici visibili</p>
              <p>Memoria disponibile {r.capacity.ramMiB} MiB · Disco disponibile nel container {r.capacity.diskMiB} MiB</p>
              {r.capacity.installed.map(x=><p key={x.name}>{x.name} · {x.mib} MiB · {x.quantization}</p>)}
              {r.capacity.running.map(x=><p key={x.name}>In memoria · {x.name} · {x.mib} MiB · {x.vramMiB} MiB su GPU</p>)}
              {r.localModels?.map(x=><p key={x.model}>{x.model} · ultimi 7 giorni · {x.runs} esecuzioni · {x.tokens_per_second??'—'} token/s</p>)}
              <small>Ultima lettura {date(r.capacity.checked)}</small>
            </details>}
            <p>
              {r.host.cores} CPU disponibili · Carico 1 min {r.host.load} · RAM libera {r.host.free} /{' '}
              {r.host.total} MiB · Processo {r.host.rss} MiB
            </p>
            <p>
              Pratiche pronte {r.queue.ready} · In errore {r.queue.stuck} · Incarichi in coda {r.queue.tasks}{' '}
              · Bloccati {r.queue.blocked} · Bozze in attesa {r.queue.pending}
            </p>
            <p>Ultimo passaggio su pratica · {r.queue.last_run ? date(r.queue.last_run) : '—'}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-left tabular-nums">
                <thead>
                  <tr>
                    {['Ruolo', 'Passaggi', 'Errori', 'Mediana', 'P95', 'Token/s'].map((t) => (
                      <th key={t} className="p-2">
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.runs.map((x) => (
                    <tr key={x.role}>
                      {[x.role, x.n, x.failed, x.median + ' s', x.p95 + ' s', x.speed ?? '—'].map((v, i) => (
                        <td key={i} className="p-2">
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <small>
              Solo passaggi delle pratiche commerciali. Il 95% termina entro il tempo P95. Le durate includono
              le fonti esterne. La velocità media considera solo le inferenze misurate.
            </small>
          </div>
          <div className={box}>
            <strong>Strategia · proposte da valutare</strong>
            {r.suggestions.map((s) => (
              <div key={s}>
                <p>{s}</p>
                <Button onClick={() => edit(s.slice(0, 260))}>Rivedi proposta</Button>
              </div>
            ))}
            {strategy && (
              <form
                className="grid gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await act({ action: 'remember', scope: 'strategia', body: strategy })) edit('');
                }}
              >
                <label>
                  Indicazione per i prossimi cicli
                  <textarea
                    className="field"
                    required
                    minLength={3}
                    maxLength={260}
                    value={strategy}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
                <Button disabled={busy} type="submit">
                  Conferma in memoria strategica
                </Button>
              </form>
            )}
            <details>
              <summary className="cursor-pointer">Rapporti settimanali · finestra di 30 giorni</summary>
              {!r.history.length && <p>In attesa del primo controllo Strategia.</p>}
              {r.history.map((h) => (
                <div className="py-2" key={h.created}>
                  <strong>
                    {date(h.created)} · Conversione {pct(h.conversion)}
                  </strong>
                  {h.suggestions.map((s) => (
                    <p key={s}>{s}</p>
                  ))}
                </div>
              ))}
            </details>
          </div>
        </>
      )}
    </>
  );
}
