import {CompanyCards,type Upkeep} from './CompanyCards';
import { CaseEvidence } from './CaseEvidence';
import { Debrief, type MeetingContext } from './Debrief';
import { VoiceDraft } from './VoiceDraft';
import { Results } from './Results';
import { CrmProposal, type Seed } from './CrmProposal';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Button, Banner, Section } from '../ui';
const names = ['Roberto · Direzione commerciale', 'Laura · Ricerca di mercato', 'Maria · Analisi tecnica e gare', 'Mimmo · CRM e relazioni', 'Verificatore · Controllo qualità'];
const sections = [
  'Direzione',
  'Gare TED',
  'Opportunità',
  'Approvazioni',
  'Follow-up',
  'Chat',
  'Registro',
  'Integrazioni',
  'Mercato e referenti',
  'Catalogo EWM',
  'Incarichi e memoria',
  'Eco CRM',
  'Risultati e strategia',
  'Dopo incontro',
  'Schede azienda',
];
const stamp = (v: string) => new Date(v).toLocaleString('it-IT');
type Briefing = {
  replay?: {sample:string; total:number; done:number; failed:number; clean:number}[] | null;
  checked: string; today: string; pending: number; drafts: number; due: number;
  urgent: number; blocked: number; missing: number; reviewed: number;
  notices: {code: string; buyer: string; title: string; day: string}[];
};
function DailyBrief({b, open,crm}: {b: Briefing; open: (tab: number) => void;crm:boolean}) {
  const [due,update]=useState<{contacts:number;overdue:number;today:number;undated:number}|null>();
  useEffect(()=>{
    if(!crm)return;
    let active=true;
    void api.office<NonNullable<typeof due>>({action:'dueContacts',day:b.today})
      .then(x=>{if(active)update(x);}).catch(()=>{if(active)update(null);});
    return ()=>{active=false;};
  },[b.checked,crm,b.today]);
  return (
    <section className={card} aria-label="Riepilogo commerciale">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>Roberto · Priorità del giorno</strong>
        <small>Aggiornato {stamp(b.checked)}</small>
      </div>
      <p>{b.urgent ? 'Controlla subito gli orari delle gare di oggi.' :
        b.pending + b.drafts ? 'Hai proposte o bozze da esaminare.' : 'Nessuna approvazione in attesa.'}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {([['Proposte da decidere',b.pending,3],['Bozze CRM aperte',b.drafts,11],
           ['Gare entro dopodomani',b.due,1]] as const).map(([label,count,tab]) => (
          <button key={label} onClick={()=>open(tab)} className="rounded-lg border border-current/20 p-3 text-left hover:underline">
            <span className="block text-2xl font-semibold">{count}</span>{label}
          </button>
        ))}
      </div>
      {crm && (due ? <button className="block text-left underline" onClick={()=>open(4)}>
        Eco CRM · {due.contacts} contatti con follow-up aperti · {due.overdue} in ritardo · {due.today} in scadenza oggi · {due.undated} senza data
      </button> : <p>{due===null?'Riepilogo CRM non disponibile':'Lettura delle scadenze CRM…'}</p>)}
      {b.replay?.map(r => <div key={r.sample} className="text-sm">
        <strong>{r.sample==='review'?'Riesame del 14 dicembre':'Campione di controllo'}</strong>
        {' · '}{r.done}/{r.total} completate · {r.clean} senza rilievi · {r.failed} errori
        <progress value={r.done} max={r.total} className="block w-full"/>
      </div>)}
      {!!b.replay?.length && <small>Confronto storico sulle fonti originali. Nessun contatto o aggiornamento CRM.</small>}
      {b.notices.map(n => (
        <a key={n.code} href={'https://ted.europa.eu/it/notice/'+encodeURIComponent(n.code)+'/html'}
           target="_blank" rel="noreferrer" className="block text-sm hover:underline">
          <strong>{n.day===b.today?'Oggi':n.day.split('-').reverse().join('/')}</strong>
          {' · '}{n.buyer} · {n.title.slice(0,100)} · TED ↗
        </a>
      ))}
      {b.due>5 && <p>Prime cinque scadenze su {b.due}. Verifica termini ed eventuali rettifiche su TED.</p>}
      <button className="text-sm underline" onClick={()=>open(2)}>
        Ultimo ciclo per pratica · {b.reviewed} da valutare · {b.blocked} bloccate · {b.missing} concluse senza giudizio
      </button>
    </section>
  );
}
type OfficeData = {
  upkeep?: Upkeep;
  whatsapp?: {configured:boolean; halted:boolean; used:number; limit:number; available:number; recipients:number; delivered:number};
  briefing?: Briefing;
  voice?: boolean;
  crmDrafts?: { id: string; draft: Seed; created: string }[];
  team?: TeamData;
  srr?: {
    active: boolean;
    finished: string | null;
    next?: string;
    done: number;
    total: number;
    directive: string;
    markdown: string;
    failures: number;
  };
  catalogue?: { edition: string; products: Product[] };
  awards: Award[];
  settings: {
    awards_status: string;
    awards_due: string;
    goal: string;
    territory: string;
    knowledge: string;
    revision: number;
    next_scan: string;
    scan_status: string;
  };
  notices: {
    code: string;
    buyer: string;
    title: string;
    link: string;
    deadline: string;
    upcoming: boolean;
    queued: boolean;
  }[];
  cases: {
    id: string;
    company: string;
    decision: string;
    assessment?: { score: number; issues: string[]; recommendation: string; next?: { owner: string; task: string } };
    notice?: string;
    modules?: string[];
    edition?: string;
    study?: string;
    verdict: string;
    proposal: string;
  }[];
  actions: {
    eligible?: boolean;
    id: string;
    body: string;
    status: string;
    recipient: string;
    channel: string;
    reason: string;
  }[];
  checks: { name: string; checked: string; next_run: string; result: string }[];
  events: { id: number; company: string; actor: string; action: string; detail: string; created: string }[];
  messages: { id: number; role: number; question: string; answer: string }[];
  report: { total: number; done: number; blocked: number; tenders: number };
  crm: boolean;
  brave: boolean;
};
type Follow = {
  id: string;
  company: string;
  title: string;
  next_due: string;
  pending: number;
  last_activity: string;
};
const card = 'rounded-xl bg-[var(--fill)] p-4 space-y-2 break-words';
const label = 'grid gap-1 text-[13px] text-label-2';
export function Office() {
  const [seed, prepare] = useState<Seed>({ name: '' });
  const [meeting,linkMeeting]=useState<MeetingContext>();
  function startMeeting(context:MeetingContext){
    linkMeeting(context);
    setTab(13);
  }
  function crmDraft(value: Seed) {
    linkMeeting(undefined);
    prepare(value);
    setTab(11);
  }
  const [allActions,expand]=useState(false);
  const [tab, setTab] = useState(0),
    [data, set] = useState<OfficeData>(),
    [msg, message] = useState(''),
    [err, error] = useState(''),
    [busy, working] = useState(false),
    [draft, setDraft] = useState(''),
    [role, select] = useState(0),
    [rows, follow] = useState<Follow[]>(),
    [filter, search] = useState('');
  async function refresh() {
    set(await api.office<OfficeData>());
  }
  useEffect(() => {
    refresh().catch(() => error('Ufficio non raggiungibile. Verifica il nodo selezionato.'));
  }, []);
  useEffect(() => {
    if (!data?.srr?.active && tab !== 10 && tab !== 0) return;
    const timer = setInterval(() => {
      if (!document.hidden)
        void api
          .office<OfficeData>()
          .then((x) => set((old) => (old ? { ...old, upkeep:x.upkeep, whatsapp: x.whatsapp, team: x.team, srr: x.srr, briefing: x.briefing, actions: x.actions, crmDrafts: x.crmDrafts } : old)))
          .catch(() => {});
    }, tab === 0 && !data?.srr?.active ? 60000 : 20000);
    return () => clearInterval(timer);
  }, [data?.srr?.active, tab]);
  async function act(payload?: Record<string, unknown>) {
    working(true);
    error('');
    message('');
    try {
      if (payload) {
        const result = await api.office<{ detail?: string; rows?: Follow[] }>(payload);
        if (result.rows) follow(result.rows);
        message(result.detail || 'Operazione completata');
      }
      await refresh();
      return true;
    } catch (e) {
      error(e instanceof Error ? e.message : 'Operazione non riuscita');
      return false;
    } finally {
      working(false);
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {sections.map((s, i) => i===14 && !data?.upkeep ? null : (
          <Button
            key={s}
            variant={tab === i ? 'filled' : 'gray'}
            onClick={() => {
              if(i!==13)linkMeeting(undefined);
              setTab(i);
              message('');
              error('');
            }}
          >
            {s}
            {i === 3 && data ? ' · ' + (data.briefing?.pending ?? data.actions.filter((x) => x.status === 'pending').length) : ''}
          </Button>
        ))}
        <Button disabled={busy} onClick={() => act()}>
          Aggiorna
        </Button>
      </div>
      {err && <Banner kind="error">{err}</Banner>}
      {msg && <p role="status">{msg}</p>}
      {data && (
        <Section title={sections[tab]}>
          <div className="space-y-4 p-5 text-sm" key={tab}>
            {tab === 13 && <Debrief meeting={meeting} unlink={()=>linkMeeting(undefined)} voice={!!data.voice} prepare={crmDraft}/>}
            {tab === 12 && <Results act={act} busy={busy} />}
            {tab === 11 && (
              <>
                {!!data.crmDrafts?.length && (
                  <div className={card}>
                    <strong>Bozze MCP · conferma solo in Eco CRM</strong>
                    {data.crmDrafts.map((d) => (
                      <div key={d.id} className="space-y-2">
                        <p>
                          {d.draft.name} · {d.draft.kind} · {d.draft.title} · {stamp(d.created)}
                        </p>
                        <Button onClick={() => prepare({ ...d.draft, id: d.id })}>Carica bozza</Button>{' '}
                        <Button
                          disabled={busy}
                          onClick={async () => {
                            if ((await act({ action: 'archiveCrm', id: d.id })) && seed.id === d.id)
                              prepare({ name: '' });
                          }}
                        >
                          Archivia bozza
                        </Button>
                      </div>
                    ))}
                    <p>Archivia manualmente dopo la verifica. Lo stato del salvataggio resta in Eco CRM.</p>
                  </div>
                )}
                {seed.id && <Button onClick={() => prepare({ name: '' })}>Nuova proposta</Button>}
                <CrmProposal key={seed.id ?? 'new'} seed={seed} startMeeting={startMeeting} />
              </>
            )}
            {tab === 10 &&
              (data.team ? (
                <Team
                  crmDraft={crmDraft}
                  team={data.team}
                  act={act}
                  active={!!data.srr?.active}
                  busy={busy}
                  draft={draft}
                  setDraft={setDraft}
                />
              ) : (
                'Incarichi non disponibili su questo nodo.'
              ))}
            {(tab === 0 || tab === 14) && data.upkeep && <CompanyCards stats={data.upkeep} open={tab===14} decide={()=>setTab(tab===0?14:3)}/>}
            {tab === 0 && data.briefing && <DailyBrief b={data.briefing} crm={data.crm} open={n=>{
                setTab(n);
                if(n===4){follow(undefined);void act({action:'followups'});}
              }} />}
            {(tab === 0 || tab === 7) && data.whatsapp && (
              <section className={card} aria-label="Roberto WhatsApp">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>Roberto · WhatsApp interno</strong>
                  <span>{data.whatsapp.halted ? 'Invii sospesi · verifica costi Meta' :
                    data.whatsapp.configured ? 'Configurato · '+data.whatsapp.available+' chat aperte su '+data.whatsapp.recipients : 'Da collegare a Meta'}</span>
                </div>
                <p>{data.whatsapp.used} di {data.whatsapp.limit} invii impegnati questo mese · {data.whatsapp.delivered} consegne confermate</p>
                <progress className="w-full" value={data.whatsapp.used} max={data.whatsapp.limit}/>
                <small>Solo risposte entro 24 ore. Scrivi ATTIVA per ricevere gli avvisi, STOP per disattivarli.</small>
              </section>
            )}
            {tab === 0 && data.srr && (
              <div className={card}>
                <strong>
                  SRR Sicilia · Governance · {data.srr.done}/{data.srr.total}
                </strong>
                <p>
                  {data.srr.finished
                    ? 'Ricognizione chiusa · controlla le riserve nelle schede'
                    : data.srr.active
                      ? 'Priorità attiva · ' + data.srr.next
                      : 'Incarico pronto'}
                </p>
                <progress className="w-full" value={data.srr.done} max={data.srr.total} />
                <p>{data.srr.directive}</p>
                <div className="flex flex-wrap gap-2">
                  {!data.srr.active && !data.srr.finished && (
                    <Button disabled={busy} onClick={() => act({ action: 'srr' })}>
                      Avvia priorità SRR
                    </Button>
                  )}
                  <Button
                    onClick={() => {
                      const a = document.createElement('a');
                      a.href = URL.createObjectURL(
                        new Blob([data.srr!.markdown], { type: 'text/markdown;charset=utf-8' }),
                      );
                      a.download = 'SRR-Sicilia-governance.md';
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
                    }}
                  >
                    Scarica Markdown{data.srr.finished ? '' : ' provvisorio'}
                  </Button>
                </div>
                <details>
                  <summary className="cursor-pointer">Consulta dossier e fonti</summary>
                  <pre className="max-h-96 overflow-auto text-xs whitespace-pre-wrap">
                    {data.srr.markdown}
                  </pre>
                </details>
              </div>
            )}
            {tab === 0 && (
              <details className={card} open>
                <summary className="font-semibold cursor-pointer">Controlli automatici</summary>
                <p>
                  Con ricerca autonoma attiva · ricerca continua a coda libera e approfondimenti interni ·
                  gare ogni 2 ore · invii ai clienti solo manuali
                </p>
                {data.checks.map((j) => (
                  <div key={j.name} className="border-t py-2">
                    <strong>{j.name}</strong> · {j.checked ? stamp(j.checked) : 'In attesa'} · prossimo
                    controllo dal {stamp(j.next_run)}
                    <p className="whitespace-pre-line">{j.result}</p>
                  </div>
                ))}
              </details>
            )}
            {tab === 0 && (
              <>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {[
                    ['Pratiche', data.report.total],
                    ['Cicli conclusi', data.report.done],
                    ['Da rivedere', data.report.blocked],
                    ['Da TED', data.report.tenders],
                  ].map(([k, v]) => (
                    <div className={card} key={k}>
                      <strong className="block text-2xl">{v}</strong>
                      {k}
                    </div>
                  ))}
                </div>
                <p className="text-label-2">
                  Pratiche create negli ultimi 7 giorni. Le direttive si applicano ai nuovi cicli.
                </p>
                <form
                  key={data.settings.revision}
                  className="grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act({
                      action: 'settings',
                      revision: data.settings.revision,
                      ...Object.fromEntries(new FormData(e.currentTarget)),
                    });
                  }}
                >
                  <label className={label}>
                    Direttiva per i cinque ruoli
                    <textarea
                      name="goal"
                      className="field"
                      rows={3}
                      defaultValue={data.settings.goal}
                      minLength={5}
                      maxLength={500}
                      required
                    />
                  </label>
                  <label className={label}>
                    Filtro geografico letterale facoltativo · città GLEIF o testo avviso TED
                    <input
                      className="field"
                      name="territory"
                      defaultValue={data.settings.territory}
                      placeholder="Es. Messina"
                      maxLength={80}
                    />
                  </label>
                  <label className={label}>
                    Note interne per il ciclo · integrano il Catalogo EWM senza sostituirlo
                    <textarea
                      className="field"
                      name="knowledge"
                      rows={5}
                      maxLength={1200}
                      defaultValue={data.settings.knowledge}
                    />
                  </label>
                  <Button type="submit" variant="filled" disabled={busy}>
                    Salva direttiva e aggiorna ricerca gare
                  </Button>
                </form>
              </>
            )}
            {tab === 1 && (
              <>
                <p>
                  {data.settings.scan_status || 'Prima scansione in attesa'} · Prossima scansione dal{' '}
                  {stamp(data.settings.next_scan)}, con ricerca autonoma attiva e nodo in esecuzione.
                </p>
                <p className="text-label-2">
                  Italia · avvisi standard di raccolta e trasporto degli ultimi 30 giorni. Verifica lotti,
                  termini e rettifiche nella fonte. Il PDF è l’avviso ufficiale, gli allegati tecnici possono
                  essere separati.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy} onClick={() => act({ action: 'scan' })}>
                    Cerca ora su TED
                  </Button>
                  <input
                    className="field"
                    placeholder="Filtra gare per ente o oggetto"
                    value={filter}
                    onChange={(e) => search(e.target.value)}
                  />
                </div>
                {data.notices
                  .filter((n) => (n.buyer + n.title).toLowerCase().includes(filter.toLowerCase()))
                  .map((n) => (
                    <div key={n.code} className={card}>
                      <strong>{n.buyer}</strong>
                      <p>{n.title}</p>
                      <p>Termine indicativo · {n.deadline || 'Da verificare'}</p>
                      <div className="flex flex-wrap items-center gap-4">
                        <a className="underline" href={n.link} target="_blank" rel="noreferrer">
                          TED {n.code}
                        </a>
                        <a
                          className="underline"
                          href={n.link.replace('/html', '/pdf')}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Avviso PDF
                        </a>
                        {n.queued ? (
                          'In lavorazione o analizzata'
                        ) : n.upcoming ? (
                          <Button disabled={busy} onClick={() => act({ action: 'notice', code: n.code })}>
                            Assegna al reparto
                          </Button>
                        ) : (
                          'Verifica manuale'
                        )}
                      </div>
                    </div>
                  ))}
              </>
            )}
            {tab === 2 && (
              <>
                <p>
                  La priorità è indicativa. Il verificatore può bloccare una pratica a prescindere dal
                  punteggio.
                </p>
                {data.cases.length === 0 && <p>Nessun ciclo concluso.</p>}
                {[...data.cases]
                  .sort((a, b) => (b.assessment?.score ?? 0) - (a.assessment?.score ?? 0))
                  .map((c) => (
                    <details key={c.id} className={card}>
                      <summary className="cursor-pointer">
                        <strong>{c.company}</strong> ·{' '}
                        {c.assessment
                          ? c.assessment.score + '/100 · ' + c.assessment.recommendation
                          : 'Storico precedente'}{' '}
                        ·{' '}
                        {c.decision === 'archive'
                          ? 'Archiviata'
                          : c.decision === 'rework'
                            ? 'Riassegnata'
                            : c.decision === 'monitor'
                              ? 'In osservazione'
                              : c.notice || ''}
                      </summary>
                      <p>{c.verdict}</p>
                      <CaseEvidence id={c.id}/>
                      {c.modules?.length ? (
                        <div className="space-y-2">
                          <p className="text-label-2">
                            Schede suggerite dal testo · {c.edition} · da verificare sul capitolato
                          </p>
                          {c.modules.map((id) => {
                            const p = data.catalogue?.products.find((x) => x.id === id);
                            return (
                              p && (
                                <details key={id}>
                                  <summary className="cursor-pointer font-semibold">{p.name}</summary>
                                  <ProductDetails product={p} />
                                </details>
                              )
                            );
                          })}
                        </div>
                      ) : null}
                      {c.study && (
                        <div className="space-y-1">
                          <strong>Approfondimento interno · da verificare</strong>
                          <p>{c.study}</p>
                        </div>
                      )}
                      {c.assessment?.next && <p><strong>{c.assessment.next.owner}</strong> · {c.assessment.next.task}</p>}
                      {c.assessment?.issues.map((i) => (
                        <p key={i} className="font-semibold">
                          {i}
                        </p>
                      ))}
                      {c.decision === 'review' && !c.assessment?.issues.length && (
                        <Button
                          onClick={() =>
                            crmDraft({
                              name: c.company,
                              kind: 'deal',
                              title: ('Opportunità · ' + c.company).slice(0, 240),
                              body: c.proposal,
                              id: c.id,
                            })
                          }
                        >
                          Prepara trattativa in Eco CRM
                        </Button>
                      )}
                      {c.decision === 'review' && (
                        <form
                          className="grid gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void act({
                              action: 'propose',
                              id: c.id,
                              ...Object.fromEntries(new FormData(e.currentTarget)),
                            });
                          }}
                        >
                          <select
                            name="channel"
                            className="field"
                            onChange={(e) => {
                              const field = e.currentTarget.form?.elements.namedItem('body');
                              if (
                                field instanceof HTMLTextAreaElement &&
                                field.value === c.proposal &&
                                e.target.value !== 'task'
                              )
                                field.value = '';
                            }}
                          >
                            <option value="task">Task CRM</option>
                            <option value="email">Email</option>
                            <option value="whatsapp">WhatsApp</option>
                            <option value="calendar">Appuntamento</option>
                          </select>
                          <input
                            defaultValue={c.company.slice(0, 180)}
                            name="recipient"
                            required
                            className="field"
                            placeholder="Azienda o destinatario"
                            maxLength={180}
                          />
                          <textarea
                            name="body"
                            required
                            rows={3}
                            className="field"
                            maxLength={1200}
                            defaultValue={c.proposal}
                          />
                          <Button type="submit" disabled={busy}>
                            Prepara bozza interna
                          </Button>
                        </form>
                      )}
                      {!['archive', 'rework'].includes(c.decision) && (
                        <form
                          className="flex flex-wrap gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void act({
                              action: 'review',
                              id: c.id,
                              ...Object.fromEntries(new FormData(e.currentTarget)),
                            });
                          }}
                        >
                          <select className="field" name="decision">
                            <option value="rework">Riassegna al coordinamento</option>
                            <option value="monitor">Metti in osservazione</option>
                            <option value="archive">Archivia</option>
                          </select>
                          <input
                            name="reason"
                            className="field"
                            placeholder="Motivo o correzione"
                            required
                            minLength={3}
                            maxLength={500}
                          />
                          <Button type="submit" disabled={busy}>
                            Conferma e ritira bozze pendenti
                          </Button>
                        </form>
                      )}
                    </details>
                  ))}
              </>
            )}
            {tab === 3 && (
              <>
                <p>
                  Solo approvazioni interne. Nessuna scrittura sul CRM e nessun invio esterno. Le bozze
                  approvate non vengono spedite automaticamente.
                </p>
                {!data.actions.some(a=>a.status==='pending'&&a.eligible!==false) && <p>Nessuna decisione in attesa.</p>}
                {(data.actions.length>5||data.actions.some(a=>a.status!=='pending'||a.eligible===false))&&<Button onClick={()=>expand(!allActions)}>{allActions?'Mostra le prime cinque':'Mostra anche le altre e lo storico'}</Button>}
                {(allActions ? data.actions : data.actions.filter(a=>a.status==='pending'&&a.eligible!==false).slice(0,5)).map((a) => (
                  <div className={card} key={a.id}>
                    <strong>
                      {a.channel} · {a.recipient}
                    </strong>
                    <p className="whitespace-pre-wrap">{a.body}</p>
                    {a.status === 'approved' && a.eligible === false && (
                      <p>Pratica non più disponibile o scaduta. Rivedi l’opportunità.</p>
                    )}
                    {a.status === 'approved' &&
                      a.eligible &&
                      ['email', 'whatsapp', 'calendar'].includes(a.channel) && (
                        <Button
                          onClick={() =>
                            crmDraft({
                              id: a.id,
                              name: a.recipient,
                              kind:
                                a.channel === 'email'
                                  ? 'compose'
                                  : a.channel === 'calendar'
                                    ? 'calendar'
                                    : 'whatsapp',
                              title: '',
                              body: a.body,
                            })
                          }
                        >
                          Controlla destinatario e prepara{' '}
                          {a.channel === 'calendar' ? 'appuntamento' : a.channel}
                        </Button>
                      )}
                    {a.channel === 'task' && a.eligible !== false && a.status === 'approved' && (
                      <Button onClick={() => crmDraft({ id: a.id, name: a.recipient, body: a.body })}>
                        Prepara task in Eco CRM
                      </Button>
                    )}
                    {a.status === 'pending' ? (
                      <form
                        className="flex flex-wrap gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = new FormData(e.currentTarget);
                          void act({
                            action: 'decide',
                            id: a.id,
                            approve: f.get('decision') === 'yes',
                            reason: f.get('reason'),
                          });
                        }}
                      >
                        <select name="decision" className="field" required defaultValue="">
                          <option value="" disabled>
                            Decidi…
                          </option>
                          <option value="no">Rifiuta</option>
                          <option value="yes">Approva internamente</option>
                        </select>
                        <input
                          name="reason"
                          required
                          minLength={3}
                          maxLength={250}
                          placeholder="Motivazione"
                          className="field"
                        />
                        <Button type="submit" disabled={busy}>
                          Conferma decisione
                        </Button>
                      </form>
                    ) : (
                      <p>
                        {a.status === 'approved'
                          ? 'Approvata internamente'
                          : a.status === 'rejected'
                            ? 'Rifiutata'
                            : 'Ritirata'}{' '}
                        · {a.reason}
                      </p>
                    )}
                  </div>
                ))}
              </>
            )}
            {tab === 4 && (
              <>
                <Button disabled={busy || !data.crm} onClick={() => act({ action: 'followups' })}>
                  Leggi i primi 30 contatti per scadenza
                </Button>
                {rows?.length === 0 && <p>Nessun follow-up aperto.</p>}
                {rows?.map((r) => (
                  <div className={card} key={r.id}>
                    <strong>
                      {r.title} · {r.company}
                    </strong>
                    <p>
                      {r.pending} da fare · Prima scadenza {r.next_due || 'da definire'} · Ultimo aggiornamento attività
                      {r.last_activity || 'non disponibile'}
                    </p>
                    <Button onClick={() => crmDraft({ name: r.title, contact: r, kind: 'manage' })}>
                      Gestisci follow-up
                    </Button>
                    <Button onClick={()=>startMeeting({contact:r})}>Racconta l’incontro</Button>
                    <Button onClick={() => crmDraft({ name: r.title, contact: r })}>
                      Prepara proposta CRM
                    </Button>
                  </div>
                ))}
              </>
            )}
            {tab === 5 && (
              <>
                <p>Chat interna con memoria per ruolo. Puoi trasferire la domanda in un nuovo incarico.</p>
                {data.voice && <>
                  <VoiceDraft disabled={busy || !!draft} insert={setDraft}/>
                  {draft && <p>Libera il campo della domanda prima di aggiungere un altro vocale.</p>}
                </>}
                <select className="field" value={role} onChange={(e) => select(Number(e.target.value))}>
                  {names.map((n, i) => (
                    <option key={i} value={i}>
                      {n}
                    </option>
                  ))}
                </select>
                <form
                  className="grid gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act({
                      action: 'chat',
                      role,
                      question: new FormData(e.currentTarget).get('question'),
                    });
                  }}
                >
                  <textarea
                    name="question"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    className="field"
                    minLength={3}
                    maxLength={800}
                    required
                    placeholder="Chiedi un parere sulle ultime pratiche"
                  />
                  <Button type="submit" disabled={busy}>
                    {busy ? 'Elaborazione…' : 'Chiedi al ruolo'}
                  </Button>
                </form>
                <Button disabled={busy || draft.trim().length < 5} onClick={() => setTab(10)}>
                  Prepara incarico dalla domanda
                </Button>
                {data.messages
                  .filter((m) => m.role === role)
                  .map((m) => (
                    <div className={card} key={m.id}>
                      <strong>{m.question}</strong>
                      <p className="whitespace-pre-line">{m.answer}</p>
                    </div>
                  ))}
              </>
            )}
            {tab === 6 &&
              data.events.map((e) => (
                <div key={e.id} className={card}>
                  <strong>
                    {e.company} · {e.action}
                  </strong>
                  <p>{e.detail}</p>
                  <small>
                    {stamp(e.created)} · {e.actor}
                  </small>
                </div>
              ))}
            {tab === 9 &&
              (data.catalogue ? (
                <Catalogue
                  catalogue={data.catalogue}
                  ask={(p, r) => {
                    setDraft(
                      'Per ' +
                        p.name +
                        ', ' +
                        [
                          'come imposteresti una demo e con quale obiettivo?',
                          'che segnali cercheresti per capire se interessa al gestore?',
                          'che cosa possiamo dimostrare e cosa dobbiamo collaudare?',
                          'quale domanda faresti al cliente per il prossimo passo?',
                          'quali promesse eviteresti in una gara?',
                        ][r],
                    );
                    select(r);
                    setTab(5);
                  }}
                />
              ) : (
                <p>Catalogo non disponibile su questo nodo.</p>
              ))}
            {tab === 8 && <Market data={data} busy={busy} act={act} />}
            {tab === 7 &&
              [
                ['Eco CRM', data.crm ? 'Configurato · sola lettura' : 'Da configurare'],
                ['Internet', 'GLEIF, TED, Indice PA e Google News'],
                ['Brave Search', data.brave ? 'Configurato' : 'Chiave API mancante'],
                ['Proposte CRM', 'Conferma personale in Eco CRM'],
                ['Email e WhatsApp ai clienti', 'Bozze nelle app · invio manuale'],
                ['Google Calendar', 'Conferma in Eco CRM · richiede calendario collegato'],
              ].map(([key, v]) => (
                <div key={key} className={card}>
                  <strong>{key}</strong>
                  <p>{v}</p>
                </div>
              ))}
          </div>
        </Section>
      )}
    </div>
  );
}
export function FileQueue({
  headers,
  rows,
  duplicates,
}: {
  headers: string[];
  rows: string[][];
  duplicates: Set<number>;
}) {
  const [column, choose] = useState(-1),
    [status, set] = useState('');
  const names = [
    ...new Set(
      rows
        .filter((_, i) => !duplicates.has(i))
        .map((r) => r[column]?.trim())
        .filter(Boolean),
    ),
  ];
  return (
    <div className={card}>
      <select className="field" value={column} onChange={(e) => choose(Number(e.target.value))}>
        <option value={-1}>Colonna ragione sociale pubblica</option>
        {headers.map((h, i) => (
          <option key={i} value={i}>
            {h}
          </option>
        ))}
      </select>
      {column >= 0 && (
        <>
          <p>{names.join(' · ')}</p>
          <Button
            disabled={!names.length}
            onClick={async () => {
              try {
                set((await api.office<{ detail: string }>({ action: 'batch', names })).detail);
              } catch {
                set('Controlla la colonna e usa solo ragioni sociali pubbliche.');
              }
            }}
          >
            Conferma {names.length} aziende in coda · ricerca pubblica, nessuna scrittura CRM
          </Button>
        </>
      )}
      <p>{status}</p>
    </div>
  );
}
export function PdfCase() {
  const [text, set] = useState(''),
    [msg, info] = useState(''),
    [busy, work] = useState(false);
  return (
    <details className={card}>
      <summary className="cursor-pointer font-semibold">Analizza un capitolato PDF</summary>
      <p>
        PDF testuale fino a 1,2 MB. Il server estrae le righe rilevanti delle prime 80 pagine. Controlla e
        correggi l’estratto prima di assegnarlo.
      </p>
      <input
        type="file"
        accept=".pdf"
        disabled={busy}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          set('');
          info('');
          if (!f) return;
          if (f.size > 1200000) return info('File troppo grande.');
          work(true);
          try {
            const bytes = new Uint8Array(await f.arrayBuffer());
            let s = '';
            for (let i = 0; i < bytes.length; i += 8192)
              s += String.fromCharCode(...bytes.slice(i, i + 8192));
            set((await api.office<{ text: string }>({ action: 'pdf', data: btoa(s) })).text);
          } catch (e) {
            info(String(e));
          } finally {
            work(false);
          }
        }}
      />
      {text && (
        <form
          className="grid gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            work(true);
            try {
              await api.addCase(String(new FormData(e.currentTarget).get('company')), text, false);
              set('');
              info('In coda');
            } catch (e) {
              info(String(e));
            } finally {
              work(false);
            }
          }}
        >
          <input
            required
            minLength={2}
            maxLength={120}
            className="field"
            name="company"
            placeholder="Ragione sociale pubblica per la ricerca esterna"
          />
          <textarea
            rows={7}
            maxLength={1800}
            className="field"
            value={text}
            onChange={(e) => set(e.target.value)}
          />
          <Button disabled={busy} type="submit">
            Conferma estratto e assegna
          </Button>
        </form>
      )}
      <p>{msg}</p>
    </details>
  );
}

type Award = {
  code: string;
  title: string;
  buyer: string;
  published: string;
  winners: string[];
  queued: string[];
  cigs: string[];
  anac_link?: string;
  contacts: null | { city: string[]; office: string[]; email: string[]; site: string[] };
};
type Intel = {
  units:
    | { name: string; office: string; manager: string; mail: string; updated: string; url: string }[]
    | null;
  articles: { title: string; url: string; description: string }[] | null;
};
function Cig({ value }: { value: string }) {
  return (
    <a
      className="underline"
      target="_blank"
      rel="noreferrer"
      href={
        'https://dati.anticorruzione.it/superset/dashboard/dettaglio_cig/?cig=' + encodeURIComponent(value)
      }
    >
      Verifica CIG {value} in BDNCP ↗
    </a>
  );
}
function Market({
  data,
  busy,
  act,
}: {
  data: OfficeData;
  busy: boolean;
  act: (v: Record<string, unknown>) => Promise<boolean>;
}) {
  const [q, setQ] = useState(''),
    [term, setTerm] = useState(''),
    [results, setResults] = useState<Intel>(),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  const filtered = data.awards.filter((a) =>
    [a.title, a.code, a.buyer, ...a.winners, ...a.cigs, ...(a.contacts?.city ?? [])]
      .join(' ')
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  async function run(value: string) {
    setTerm(value);
    setPending(true);
    setError('');
    setResults(undefined);
    try {
      setResults(await api.office<Intel>({ action: 'intel', query: value }));
    } catch {
      setError('Ricerca non riuscita. Controlla il testo e riprova.');
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="space-y-4">
      <h3 id="market-search" className="font-semibold">
        Uffici pubblici e notizie
      </h3>
      <p>
        Usa solo nomi pubblici di enti, aziende o territori. La ricerca interroga Indice PA e Google News. Le
        notizie sono indizi da verificare.
      </p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(term.trim());
        }}
      >
        <input
          className="field flex-1"
          placeholder="Es. Catania"
          value={term}
          disabled={pending}
          onChange={(e) => {
            setTerm(e.target.value);
            setResults(undefined);
          }}
          minLength={3}
          maxLength={130}
          required
        />
        <Button type="submit" disabled={pending || term.trim().length < 3}>
          {pending ? 'Ricerca…' : 'Cerca referenti e notizie'}
        </Button>
      </form>
      {error && <Banner kind="error">{error}</Banner>}
      {results && (
        <div className={card}>
          <strong>Uffici ambiente e rifiuti · {results.units?.length ?? 'IPA non disponibile'}</strong>
          {results.units?.length === 0 && (
            <p>Nessun ufficio pertinente nei risultati restituiti. Prova con il comune.</p>
          )}
          {results.units?.map((u) => (
            <div key={u.url} className="py-2 border-t">
              <a className="underline" href={u.url} target="_blank" rel="noreferrer">
                {u.name} · {u.office} ↗
              </a>
              <p>{[u.manager, u.mail, u.updated].filter(Boolean).join(' · ')}</p>
            </div>
          ))}
          <strong>Notizie · {results.articles?.length ?? 'fonte non disponibile'}</strong>
          {results.articles?.map((n) => (
            <p key={n.url}>
              <a href={n.url} className="underline" target="_blank" rel="noreferrer">
                {n.title} ↗
              </a>{' '}
              · {n.description}
            </p>
          ))}
        </div>
      )}
      <h3 className="font-semibold">Aggiudicazioni e operatori</h3>
      <p>
        {data.settings.awards_status ?? 'Prima ricerca in attesa'} · TED Italia, raccolta e trasporto, ultimi
        90 giorni. Prossimo controllo dal {stamp(data.settings.awards_due)}.
      </p>
      <p>
        ANAC · scheda selezionata manualmente e link per CIG. Nessuna sincronizzazione BDNCP. Verifica lotti,
        esecuzione e ruolo del referente prima di proporre un contatto.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          className="field flex-1"
          placeholder="Filtra per azienda, ente, luogo o CIG"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Button disabled={busy} onClick={() => act({ action: 'scan' })}>
          Aggiorna TED
        </Button>
      </div>
      {/^[A-Z0-9]{10}$/.test(q.trim().toUpperCase()) && <Cig value={q.trim().toUpperCase()} />}
      <p>
        {filtered.length} avvisi ·{' '}
        {new Set(filtered.flatMap((a) => a.winners.map((w) => w.toLowerCase()))).size} denominazioni distinte
      </p>
      {filtered.map((a) => (
        <details key={a.code} className={card}>
          <summary className="cursor-pointer">
            <strong>{a.winners.join(' · ')}</strong> — {a.buyer} · {a.published}
          </summary>
          <p>{a.title}</p>
          <div className="flex flex-wrap gap-3">
            <a
              className="underline"
              target="_blank"
              rel="noreferrer"
              href={a.anac_link || 'https://ted.europa.eu/it/notice/' + a.code + '/html'}
            >
              {a.anac_link ? 'ANAC' : 'TED'} {a.code} ↗
            </a>
            {a.cigs.map((c) => (
              <Cig key={c} value={c} />
            ))}
          </div>
          {a.contacts ? (
            <p>
              Recapiti pubblicati ·{' '}
              {[...a.contacts.office, ...a.contacts.city, ...a.contacts.email, ...a.contacts.site].join(
                ' · ',
              ) || 'non indicati'}
            </p>
          ) : (
            <p>Consulta la fonte per verificare i recapiti dei singoli operatori.</p>
          )}
          {a.winners.map((w) => (
            <div key={w} className="flex flex-wrap gap-2 items-center">
              <span>{w}</span>
              <Button
                disabled={busy || a.queued.includes(w)}
                onClick={() => act({ action: 'award', code: a.code, company: w })}
              >
                {a.queued.includes(w) ? 'Già assegnato' : 'Assegna al ciclo'}
              </Button>
              <Button
                disabled={pending || w.length > 130 || w.length < 3}
                onClick={async () => {
                  await run(w);
                  document.getElementById('market-search')?.scrollIntoView();
                }}
              >
                Cerca fonti
              </Button>
            </div>
          ))}
        </details>
      ))}
    </div>
  );
}
type Product = {
  objection: string;
  response: string;
  id: string;
  name: string;
  area: string;
  keywords: string[];
  capability: string;
  question: string;
  demo: string;
  limit: string;
  source: string;
  url?: string;
};
function ProductDetails({ product: p }: { product: Product }) {
  return (
    <div className="space-y-3 py-3">
      <p>{p.capability}</p>
      <dl className="grid gap-3 md:grid-cols-2">
        <div>
          <dt className="font-semibold">Da chiedere al cliente</dt>
          <dd>{p.question}</dd>
        </div>
        <div>
          <dt className="font-semibold">Prova da proporre</dt>
          <dd>{p.demo}</dd>
        </div>
      </dl>
      <div className="rounded-lg border border-current/20 p-3">
        <strong>Limiti e verifiche</strong>
        <p>{p.limit}</p>
      </div>
      <div>
        <p className="font-semibold">Esempio di obiezione · {p.area}</p>
        <p className="italic">«{p.objection}»</p>
        <p>{p.response}</p>
      </div>
      <p className="text-label-2">
        Fonte ·{' '}
        {p.url ? (
          <a className="underline" href={p.url} target="_blank" rel="noreferrer">
            {p.source} ↗
          </a>
        ) : (
          p.source
        )}
      </p>
    </div>
  );
}
function Catalogue({
  catalogue,
  ask,
}: {
  catalogue: NonNullable<OfficeData['catalogue']>;
  ask: (p: Product, r: number) => void;
}) {
  const [query, search] = useState(''),
    [area, choose] = useState('');
  const norm = (x: string) =>
    x
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ');
  const filtered = catalogue.products.filter(
    (p) =>
      (!area || p.area === area) &&
      norm(query)
        .trim()
        .split(' ')
        .every((k) =>
          norm(
            [p.id, p.area, p.name, ...p.keywords, p.capability, p.limit, p.demo, p.question].join(' '),
          ).includes(k),
        ),
  );
  return (
    <div className="space-y-3">
      <p>
        Edizione {catalogue.edition} · {catalogue.products.length} schede per i cinque ruoli. Ogni analisi usa
        fino a tre schede pertinenti. Le funzionalità indicate vanno verificate per la singola fornitura.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          className="field flex-1"
          aria-label="Cerca nel catalogo"
          placeholder="Es. pesa a ponte, RFID, MUD"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label="Area" className="field" value={area} onChange={(e) => choose(e.target.value)}>
          <option value="">Tutte le aree</option>
          {[...new Set(catalogue.products.map((p) => p.area))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </div>
      <p>{filtered.length} schede</p>
      {filtered.map((p) => (
        <details key={p.id} className={card}>
          <summary className="cursor-pointer">
            <strong>{p.name}</strong> · {p.area} · {p.id}
          </summary>
          <ProductDetails product={p} />
          <p>Prepara una domanda per il ruolo</p>
          <div className="flex flex-wrap gap-2">
            {names.map((n, i) => (
              <Button key={n} onClick={() => ask(p, i)}>
                {n}
              </Button>
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}

type TeamData = {
  memory: {
    id: string;
    scope: string;
    role: number | null;
    company: string;
    body: string;
    created: string;
  }[];
  tasks: {
    id: string;
    company: string;
    instruction: string;
    state: string;
    route: number[];
    step: number;
    attempts: number;
    version: number;
    updated: string;
    history: { role: number; text: string; crm?: string }[];
  }[];
};
function Team({
  crmDraft,
  team,
  busy,
  act,
  active,
  draft,
  setDraft,
}: {
  crmDraft: (seed: Seed) => void;
  team: TeamData;
  busy: boolean;
  act: (p: Record<string, unknown>) => Promise<boolean>;
  active: boolean;
  draft: string;
  setDraft: (s: string) => void;
}) {
  const [scope, change] = useState('azienda'),
    [body, note] = useState(''),
    [company, client] = useState(''),
    [query, filter] = useState('');
  const states: Record<string, string> = {
    queued: 'In coda',
    blocked: 'Bloccato dopo tre tentativi',
    review: 'Da verificare',
    done: 'Chiuso',
    cancelled: 'Annullato',
  };
  return (
    <>
      <p>
        Direzione assegna il lavoro agli specialisti. Il verificatore ti restituisce la sintesi per la
        revisione. Nessun invio o modifica al CRM.
      </p>
      {active && <strong>La ricerca SRR ha precedenza su questi incarichi.</strong>}
      <form
        className={card}
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (
            await act({
              action: 'assign',
              instruction: draft,
              company: f.get('company'),
              specialist: Number(f.get('role')),
            })
          )
            setDraft('');
        }}
      >
        <strong>Nuovo incarico</strong>
        <textarea
          className="field"
          placeholder="Descrivi il risultato che ti serve"
          required
          minLength={5}
          maxLength={1000}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <input
          name="company"
          className="field"
          maxLength={180}
          placeholder="Ragione sociale esatta per richiamare note e pratiche (facoltativa)"
        />
        <select name="role" className="field">
          {['Automatico in base al testo', ...names.slice(1, 4)].map((s, i) => (
            <option key={i} value={i}>
              {s}
            </option>
          ))}
        </select>
        <Button type="submit" disabled={busy}>
          Assegna al reparto
        </Button>
      </form>
      <details className={card}>
        <summary className="cursor-pointer">Memoria permanente · {team.memory.length} note attive</summary>
        <p>
          Ogni ruolo legge le due note più recenti per ambito applicabile, fino a 260 caratteri ciascuna. Le
          note cliente richiedono la ragione sociale esatta.
        </p>
        <form
          className="grid gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            if (await act({ action: 'remember', scope, role: Number(f.get('role')), company, body }))
              note('');
          }}
        >
          <select className="field" value={scope} onChange={(e) => change(e.target.value)}>
            {['azienda', 'ruolo', 'cliente', 'strategia'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          {scope === 'cliente' && (
            <input
              className="field"
              required
              maxLength={180}
              value={company}
              onChange={(e) => client(e.target.value)}
              placeholder="Ragione sociale"
            />
          )}
          {scope === 'ruolo' && (
            <select className="field" name="role">
              {names.map((s, i) => (
                <option key={i} value={i}>
                  {s}
                </option>
              ))}
            </select>
          )}
          <textarea
            className="field"
            required
            minLength={3}
            maxLength={800}
            value={body}
            onChange={(e) => note(e.target.value)}
            placeholder="Inserisci solo informazioni verificate"
          />
          <Button type="submit" disabled={busy}>
            Conferma e memorizza
          </Button>
        </form>
        <input
          className="field"
          placeholder="Cerca nelle note"
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
        {team.memory
          .filter((m) =>
            (m.scope + ' ' + m.company + ' ' + m.body).toLowerCase().includes(query.toLowerCase()),
          )
          .map((m) => (
            <div key={m.id} className={card}>
              <strong>
                {m.scope} · {m.company || (m.role !== null ? names[m.role] : 'EWM')} · {stamp(m.created)}
              </strong>
              <p>{m.body}</p>
              <Button disabled={busy} onClick={() => act({ action: 'retire', id: m.id })}>
                Archivia nota
              </Button>
            </div>
          ))}
      </details>
      {team.tasks.map((t) => {
        const move = (choice: string, feedback = '') =>
          act({ action: 'resolve', choice, feedback, id: t.id, version: t.version });
        return (
          <article className={card} key={t.id}>
            <strong>
              {states[t.state]} · {t.company || 'Reparto'} · {stamp(t.updated)}
            </strong>
            <p className="whitespace-pre-wrap">{t.instruction}</p>
            <p>
              {t.route.map((r, i) => (i < t.step ? '✓ ' : i === t.step ? '→ ' : '') + names[r]).join(' · ')}
            </p>
            {t.attempts > 0 && <p>Tentativi falliti · {t.attempts}/3</p>}
            {t.history.map((h, i) => (
              <details key={i} open={i === t.history.length - 1}>
                <summary className="cursor-pointer">{names[h.role] || 'Revisore'}</summary>
                <p className="whitespace-pre-wrap">{h.text}</p>
                {h.role === 3 && <small>Eco CRM · {h.crm}</small>}
              </details>
            ))}
            {t.state === 'review' && (
              <Button onClick={() => crmDraft({ name: t.company, id: t.id, body: t.history.at(-1)?.text })}>
                Prepara proposta in Eco CRM
              </Button>
            )}
            {t.state === 'review' && (
              <>
                <form
                  className="grid gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void move('revise', String(new FormData(e.currentTarget).get('feedback')));
                  }}
                >
                  <input
                    required
                    name="feedback"
                    className="field"
                    placeholder="Indica cosa approfondire"
                    maxLength={500}
                  />
                  <Button disabled={busy} type="submit">
                    Rimanda al reparto
                  </Button>
                </form>
                <Button disabled={busy} onClick={() => move('done')}>
                  Chiudi incarico
                </Button>
                <Button
                  disabled={busy}
                  onClick={(e) => {
                    note(t.history.at(-1)?.text.slice(0, 800) || '');
                    client(t.company);
                    change(t.company ? 'cliente' : 'strategia');
                    const d = e.currentTarget.closest('article')?.parentElement?.querySelector('details');
                    if (d) {
                      d.open = true;
                      d.scrollIntoView();
                    }
                  }}
                >
                  Rivedi per la memoria
                </Button>
              </>
            )}
            {t.state === 'blocked' && (
              <Button disabled={busy} onClick={() => move('retry')}>
                Riprova
              </Button>
            )}
            {['queued', 'blocked', 'review'].includes(t.state) && (
              <Button disabled={busy} variant="gray" onClick={() => move('cancelled')}>
                Annulla incarico
              </Button>
            )}
          </article>
        );
      })}
    </>
  );
}
