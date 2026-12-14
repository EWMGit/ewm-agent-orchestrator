import { getPool } from '../db/pool.js';
import { decryptSecret } from '../routes/nodes.js';

/**
 * Strumenti MCP della sezione Commerciale.
 *
 * L'ufficio commerciale gira su un nodo remoto (sezione "commerciale" in Server remoti):
 * questi strumenti chiamano le stesse API che usa la Dashboard tramite il proxy,
 * con la chiave del nodo cifrata nel DB. Nessun invio esterno: le bozze restano interne.
 * Le risposte sono compattate per consumare pochi token.
 */

export const ROLE_NAMES = ['direzione', 'ricerca', 'tecnico_gare', 'crm', 'verificatore'] as const;
const ROLE_LABELS = ['Direzione', 'Ricerca', 'Tecnico gare', 'CRM e relazioni', 'Verificatore'];

type Caller = { uid: string | null };
type NodeRow = { id: string; name: string; base_url: string; api_key_encrypted: string };

const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});
const limitProp = { type: 'integer', minimum: 1, maximum: 100, description: 'Max risultati (default 20)' };

const uuid = str('Identificativo UUID', { format: 'uuid' });
const teamScopes = ['azienda', 'ruolo', 'cliente', 'strategia'];
export const COMMERCIAL_TOOLS = [
  {
    name: 'commercial_results',
    description: 'Rapporto in sola lettura su analisi, fonti, conversioni confermate manualmente, code, errori, prestazioni e suggerimenti. I punteggi non sono vendite. Gli esiti si registrano nel pannello.',
    inputSchema: obj({days:{type:'integer',enum:[7,30,90],description:'Giorni di osservazione, predefinito 30'}}),
  },
  {
    name: 'commercial_crm_card',
    description: 'Legge la scheda Eco CRM per ID da commercial_search con source=crm, ultima attività e follow-up aperti. Sola lettura.',
    inputSchema: obj({ id: uuid }, ['id']),
  },
  {
    name: 'commercial_crm_prepare',
    description: 'Crea solo una bozza interna in Commerciale → Eco CRM. Per ogni modifica serve la conferma personale nel CRM. Nessun invio, nessuna scrittura CRM. Usa ID e nome esatti da commercial_search con source=crm, salvo nuovo contatto.',
    inputSchema: obj({
      kind: str('compose prepara email, email modifica indirizzo, phone modifica telefono, whatsapp prepara messaggio, calendar prepara evento, deal apre trattativa, manage apre gestione follow-up nel CRM. Nessun invio.', { enum: ['task','followup','note','contact','email','phone','compose','whatsapp','deal','calendar','manage'] }),
      name: str('Nome esatto del contatto o nome nuovo', { maxLength: 160 }),
      contactId: str('UUID del contatto obbligatorio salvo nuovo contatto', { format: 'uuid' }),
      title: str('Titolo oppure nuovo valore email/telefono. Oggetto per compose. Omettere per contact, whatsapp e manage.', {maxLength:240}),
      body: str('Testo semplice, obbligatorio per compose/whatsapp. Omettere per email, phone e manage', {maxLength:3000}),
      due: str('Data ISO obbligatoria per calendar e followup, facoltativa per task', {format:'date'}),
      start: str('Ora iniziale HH:mm in Italia per calendar'),
      end: str('Ora finale HH:mm in Italia per calendar'),
      priority: str('Priorità', {enum:['Bassa','Media','Alta','Urgente']}),
      type: str('Tipo nuovo contatto', {enum:['Azienda','Persona']}),
    }, ['kind','name']),
  },
  {
    name: 'commercial_crm_drafts',
    description: 'Bozze interne attive per Eco CRM. Lo stato di salvataggio va verificato nel CRM. Indica id per il testo.',
    inputSchema: obj({id:uuid,limit:limitProp}),
  },
  {
    name: 'commercial_team_assign',
    description: 'Assegna un incarico interno con passaggi fra ruoli e verifica finale. La ricerca SRR attiva mantiene la precedenza.',
    inputSchema: obj({instruction:str('Obiettivo e risultato atteso',{minLength:5,maxLength:1000}),company:str('Ragione sociale esatta'),specialist:str('Specialista oppure selezione automatica',{enum:['auto','ricerca','tecnico_gare','crm']})},['instruction']),
  },
  {
    name: 'commercial_team_tasks',
    description: 'Elenca incarichi con versione e percorso. Per leggere i contributi passa id. Include gli ultimi 25 incarichi chiusi o annullati.',
    inputSchema: obj({id:uuid,state:str('Stato',{enum:['queued','review','done','blocked','cancelled']}),limit:limitProp}),
  },
  {
    name: 'commercial_team_resolve',
    description: 'Su richiesta esplicita, rimanda un incarico in revisione con feedback, riprova, chiudi o annulla. Nessuna conferma CRM.',
    inputSchema: obj({id:uuid,version:{type:'integer',minimum:0},choice:str('Azione',{enum:['revise','retry','done','cancelled']}),feedback:str('Obbligatorio per revise',{maxLength:500})},['id','version','choice']),
  },
  {
    name: 'commercial_memory_search',
    description: 'Cerca nelle note commerciali confermate. Sola lettura. Conferma e archiviazione delle note restano nel pannello.',
    inputSchema: obj({q:str('Testo o azienda'),scope:str('Ambito',{enum:teamScopes}),limit:limitProp}),
  },
  {
    name: 'commercial_overview',
    description:
      'Fotografia compatta dell ufficio commerciale: direttiva, priorita SRR, report, controlli automatici, bozze da approvare, ultime opportunita, gare in arrivo e stato integrazioni.',
    inputSchema: obj({}),
  },
  {
    name: 'commercial_ask_role',
    description:
      'Fa una domanda a uno dei 5 ruoli AI dell ufficio commerciale (con memoria per ruolo) e restituisce la risposta. Ruoli: direzione, ricerca, tecnico_gare, crm, verificatore. Puo richiedere fino a ~90s.',
    inputSchema: obj(
      {
        role: str('Ruolo a cui chiedere', { enum: [...ROLE_NAMES] }),
        question: str('Domanda in italiano (3-800 caratteri)'),
      },
      ['role', 'question']
    ),
  },
  {
    name: 'commercial_role_history',
    description: 'Ultime domande e risposte della chat con un ruolo AI commerciale.',
    inputSchema: obj({ role: str('Ruolo', { enum: [...ROLE_NAMES] }), limit: limitProp }, ['role']),
  },
  {
    name: 'commercial_list_opportunities',
    description: 'Elenco compatto delle opportunita valutate dall ufficio (azienda, decisione, punteggio, verdetto), con filtri.',
    inputSchema: obj({
      decision: str('Filtra per decisione (es. review, monitor, archive, rework)'),
      q: str('Testo da cercare in azienda, verdetto o proposta'),
      limit: limitProp,
    }),
  },
  {
    name: 'commercial_get_opportunity',
    description: 'Dettaglio completo di un opportunita: valutazione del verificatore, studio, moduli EWM, verdetto e proposta.',
    inputSchema: obj({ id: str('ID dell opportunita') }, ['id']),
  },
  {
    name: 'commercial_review_opportunity',
    description: 'Decisione su un opportunita: rework (riassegna al coordinamento), monitor (osservazione) o archive. Ritira le bozze pendenti.',
    inputSchema: obj(
      {
        id: str('ID dell opportunita'),
        decision: str('Decisione', { enum: ['rework', 'monitor', 'archive'] }),
        reason: str('Motivo o correzione (3-500 caratteri)'),
      },
      ['id', 'decision', 'reason']
    ),
  },
  {
    name: 'commercial_propose_draft',
    description: 'Prepara una bozza INTERNA (task CRM, email, WhatsApp o appuntamento) per un opportunita in review. Nessun invio esterno.',
    inputSchema: obj(
      {
        id: str('ID dell opportunita'),
        channel: str('Canale', { enum: ['task', 'email', 'whatsapp', 'calendar'] }),
        recipient: str('Azienda o destinatario (max 180)'),
        body: str('Testo della bozza (max 1200)'),
      },
      ['id', 'channel', 'recipient', 'body']
    ),
  },
  {
    name: 'commercial_list_drafts',
    description: 'Bozze interne (approvazioni) con stato pending/approved/rejected.',
    inputSchema: obj({ status: str('Filtro stato (default pending)', { enum: ['pending', 'approved', 'rejected', 'all'] }) }),
  },
  {
    name: 'commercial_decide_draft',
    description: 'Approva o rifiuta internamente una bozza. Le bozze approvate NON vengono spedite automaticamente.',
    inputSchema: obj(
      {
        id: str('ID della bozza'),
        approve: { type: 'boolean' },
        reason: str('Motivazione (3-250 caratteri)'),
      },
      ['id', 'approve', 'reason']
    ),
  },
  {
    name: 'commercial_queue',
    description: 'Coda delle pratiche commerciali (ricerca continua): statistiche, stato discovery e pratiche con passo, errori e fonti.',
    inputSchema: obj({ q: str('Filtra per azienda'), limit: limitProp }),
  },
  {
    name: 'commercial_add_companies',
    description: 'Mette in coda una o piu aziende (ragioni sociali pubbliche) per la ricerca commerciale. Nessuna scrittura sul CRM.',
    inputSchema: obj(
      {
        companies: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 50 },
        evidence: str('Contesto o evidenze (solo con una azienda)'),
        weekly: { type: 'boolean', description: 'Ricontrollo settimanale (solo con una azienda)' },
      },
      ['companies']
    ),
  },
  {
    name: 'commercial_queue_case',
    description: 'Riprova o ferma una pratica in coda.',
    inputSchema: obj({ id: str('ID della pratica'), action: str('Azione', { enum: ['retry', 'stop'] }) }, ['id', 'action']),
  },
  {
    name: 'commercial_tenders',
    description: 'Gare TED in arrivo e aggiudicazioni recenti (con vincitori, CIG e recapiti pubblicati), filtrabili per testo.',
    inputSchema: obj({ q: str('Filtra per ente, oggetto, vincitore o citta'), limit: limitProp }),
  },
  {
    name: 'commercial_assign',
    description: 'Assegna al reparto una gara TED (type=notice, code) o un vincitore di aggiudicazione (type=award, code, company).',
    inputSchema: obj(
      {
        type: str('Tipo', { enum: ['notice', 'award'] }),
        code: str('Codice TED'),
        company: str('Vincitore (solo per award)'),
      },
      ['type', 'code']
    ),
  },
  {
    name: 'commercial_search',
    description: 'Cerca su Eco CRM (sola lettura) o sul web (fonti pubbliche).',
    inputSchema: obj(
      { query: str('Testo da cercare'), source: str('Dove cercare (default web)', { enum: ['crm', 'web'] }) },
      ['query']
    ),
  },
  {
    name: 'commercial_market_intel',
    description: 'Mercato e referenti: uffici della PA (Indice PA) e notizie su un ente o azienda.',
    inputSchema: obj({ query: str('Ente, azienda o tema (3-130 caratteri)') }, ['query']),
  },
  {
    name: 'commercial_brief',
    description: 'Fa scrivere al modello locale un analisi commerciale da un istruzione e da evidenze testuali (max 10.000 caratteri).',
    inputSchema: obj({ instruction: str('Cosa vuoi ottenere'), evidence: str('Dati, testo o risultati di ricerca') }, ['instruction', 'evidence']),
  },
  {
    name: 'commercial_catalogue',
    description: 'Catalogo EWM: prodotti con capacita, domande da fare al cliente, demo, limiti, obiezioni e risposte.',
    inputSchema: obj({ q: str('Filtra per nome, area o parola chiave') }),
  },
  {
    name: 'commercial_followups',
    description: 'Follow-up aperti letti da Eco CRM (sola lettura).',
    inputSchema: obj({}),
  },
  {
    name: 'commercial_log',
    description: 'Registro delle attivita dell ufficio commerciale (piu recenti prima).',
    inputSchema: obj({ q: str('Filtra per azienda o azione'), limit: limitProp }),
  },
  {
    name: 'commercial_srr_dossier',
    description: 'Dossier Markdown della priorita SRR Sicilia (governance), con avanzamento.',
    inputSchema: obj({}),
  },
  {
    name: 'commercial_set_directive',
    description: 'Aggiorna la direttiva dei cinque ruoli, il filtro geografico e/o le note interne. I campi omessi restano invariati.',
    inputSchema: obj({
      goal: str('Direttiva (5-500 caratteri)'),
      territory: str('Filtro geografico letterale (max 80), stringa vuota per toglierlo'),
      knowledge: str('Note interne (max 1200)'),
    }),
  },
  {
    name: 'commercial_control',
    description:
      'Comandi dell ufficio: scan (cerca ora su TED), search_now (ricerca pratiche ora), discovery_on/discovery_off (ricerca autonoma), start_srr, pause/resume del nodo commerciale.',
    inputSchema: obj(
      {
        action: str('Comando', {
          enum: ['scan', 'search_now', 'discovery_on', 'discovery_off', 'start_srr', 'pause', 'resume'],
        }),
      },
      ['action']
    ),
  },
];

const COMMERCIAL_NAMES = new Set(COMMERCIAL_TOOLS.map((t) => t.name));
export const isCommercialTool = (name: string) => COMMERCIAL_NAMES.has(name);

async function commercialNode(): Promise<NodeRow> {
  const res = await getPool().query<NodeRow>(
    `SELECT id, name, base_url, api_key_encrypted FROM remote_nodes
     WHERE enabled = TRUE AND section = 'commerciale' ORDER BY created_at ASC LIMIT 1`
  );
  const node = res.rows[0];
  if (!node) throw new Error('Nessun server remoto attivo nella sezione Commerciale');
  return node;
}

/** Il nodo usa X-Ewm-Reviewer per il registro: con la chiave statica usa il primo admin. */
async function reviewerId(caller: Caller): Promise<string> {
  if (caller.uid) return caller.uid;
  const res = await getPool().query<{ id: string }>(
    `SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1`
  );
  return res.rows[0]?.id ?? 'mcp';
}

type CallOptions = { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number };

export async function callCommercial<T>(path: string, caller: Caller, opts: CallOptions = {}): Promise<T> {
  const node = await commercialNode();
  const headers: Record<string, string> = { Accept: 'application/json' };
  const apiKey = decryptSecret(node.api_key_encrypted);
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (path === '/api/commercial/office') headers['X-Ewm-Reviewer'] = await reviewerId(caller);
  const method = opts.method ?? (opts.body === undefined ? 'GET' : 'POST');
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  let res: globalThis.Response;
  try {
    res = await fetch(`${node.base_url}${path}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(opts.body ?? {}) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  } catch (err) {
    throw new Error(`Nodo commerciale "${node.name}" non raggiungibile: ${err instanceof Error ? err.message : String(err)}`);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { text: text.slice(0, 2000) };
  }
  if (!res.ok) {
    const msg = (data as { error?: string }).error ?? text.slice(0, 300);
    throw new Error(`Nodo commerciale HTTP ${res.status}: ${msg}`);
  }
  return data as T;
}

// --- Tipi minimi dei dati restituiti dal nodo (vedi client/src/pages/Office.tsx) ---
type Office = {
  team?: {
    tasks: {id:string;state:string;route:number[];step:number;history:unknown[];version:number;instruction:string}[];
    memory: {id:string;scope:string;role:number|null;company:string;body:string}[];
  };
  crmDrafts?: {id:string;created:string;draft:{kind:string;name:string;title:string;body:string}}[];
  srr?: { active: boolean; finished: string | null; next?: string; done: number; total: number; directive: string; markdown: string; failures: number };
  catalogue?: { edition: string; products: Record<string, unknown>[] };
  awards: { code: string; title: string; buyer: string; published: string; winners: string[]; queued: string[]; cigs: string[]; anac_link?: string; contacts: null | Record<string, string[]> }[];
  settings: { goal: string; territory: string; knowledge: string; revision: number; next_scan: string; scan_status: string; awards_status: string; awards_due: string };
  notices: { code: string; buyer: string; title: string; link: string; deadline: string; upcoming: boolean; queued: boolean }[];
  cases: { id: string; company: string; decision: string; assessment?: { score: number; issues: string[]; recommendation: string }; verdict: string; proposal: string; [k: string]: unknown }[];
  actions: { id: string; body: string; status: string; recipient: string; channel: string; reason: string }[];
  checks: { name: string; checked: string; next_run: string; result: string }[];
  events: { id: number; company: string; actor: string; action: string; detail: string; created: string }[];
  messages: { id: number; role: number; question: string; answer: string }[];
  report: { total: number; done: number; blocked: number; tenders: number };
  crm: boolean;
  brave: boolean;
};
type Cases = {
  stats?: Record<string, number>;
  discovery?: { enabled: boolean; next_run: string; outcome: string | null };
  paused: boolean;
  cases: { id: string; company: string; step: number; notes: string[]; evidence: string; weekly: boolean; due: string; updated: string; attempts: number; error: string | null; sources: { title: string; url: string }[] }[];
};

const cut = (v: unknown, n: number) => {
  const s = typeof v === 'string' ? v : v == null ? '' : String(v);
  return s.length > n ? `${s.slice(0, n)}…` : s;
};
const limitOf = (args: Record<string, unknown>, def = 20) => Math.min(100, Math.max(1, Number(args.limit ?? def) || def));
const textOf = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const matches = (q: string, ...fields: unknown[]) =>
  !q || fields.flat().join(' ').toLowerCase().includes(q.toLowerCase());
export function roleIndex(v: unknown): number {
  const i = ROLE_NAMES.indexOf(String(v) as (typeof ROLE_NAMES)[number]);
  if (i < 0) throw new Error(`Ruolo non valido. Usa: ${ROLE_NAMES.join(', ')}`);
  return i;
}
const summarizeCase = (c: Office['cases'][number]) => ({
  id: c.id,
  company: c.company,
  decision: c.decision,
  score: c.assessment?.score ?? null,
  verdict: cut(c.verdict, 200),
});

const office = (caller: Caller) => callCommercial<Office>('/api/commercial/office', caller, { timeoutMs: 45_000 });
const officeAction = <T = { detail?: string }>(caller: Caller, body: Record<string, unknown>) =>
  callCommercial<T>('/api/commercial/office', caller, { body, timeoutMs: 95_000 });

export function crmDraftAction(args: Record<string,unknown>) {
  const allowed=['kind','name','contactId','title','body','due','priority','type','start','end'];
  if(Object.keys(args).some(k=>!allowed.includes(k))) throw Error('Sono ammesse solo bozze senza conferma');
  return {...args,action:'draftCrm'};
}

export async function executeCommercialTool(name: string, args: Record<string, unknown>, caller: Caller): Promise<unknown> {
  switch (name) {
    case 'commercial_results':
      return officeAction(caller,{action:'results',days:args.days??30});
    case 'commercial_crm_card':
      return officeAction(caller,{action:'crmCard',id:args.id});
    case 'commercial_crm_prepare':
      return officeAction(caller,crmDraftAction(args));
    case 'commercial_crm_drafts': {
      const drafts=(await office(caller)).crmDrafts;
      if (!drafts) throw Error('Bozze CRM non disponibili sul nodo');
      if(args.id) return drafts.find(x=>x.id===args.id)??{error:'Bozza assente o archiviata'};
      return drafts.slice(0,limitOf(args)).map(({id,created,draft})=>({id,created,kind:draft.kind,name:draft.name}));
    }
    case 'commercial_team_assign': {
      const specialist = !args.specialist || args.specialist==='auto' ? 0 : roleIndex(args.specialist);
      if(specialist===4) throw Error('Il verificatore è già incluso');
      return officeAction(caller,{action:'assign',instruction:args.instruction,company:args.company,specialist});
    }
    case 'commercial_team_resolve':
      return officeAction(caller,{action:'resolve',id:args.id,version:args.version,choice:args.choice,feedback:args.feedback});
    case 'commercial_team_tasks': {
      const team=(await office(caller)).team;
      if(!team) throw Error('Incarichi non disponibili sul nodo');
      if(args.id) return team.tasks.find(t=>t.id===args.id)??{error:'Incarico non trovato'};
      return team.tasks.filter(t=>!args.state||args.state===t.state).slice(0,limitOf(args)).map(({history,route,...t})=>({...t,route:route.map(i=>ROLE_NAMES[i]),contributions:history.length}));
    }
    case 'commercial_memory_search': {
      const team=(await office(caller)).team;
      if(!team) throw Error('Memoria non disponibile sul nodo');
      return team.memory.filter(m=>(!args.scope||m.scope===args.scope)&&matches(textOf(args.q),m.company,m.body)).slice(0,limitOf(args)).map(m=>({...m,role:m.role===null?null:ROLE_NAMES[m.role]}));
    }
    case 'commercial_overview': {
      const d = await office(caller);
      return {
        team_tasks: d.team?.tasks.filter(t=>['queued','review','blocked'].includes(t.state)).length,
        crm_drafts: d.crmDrafts?.length,
        crm_policy: 'Solo lettura e bozze. Conferma personale in Eco CRM.',
        directive: d.settings.goal,
        territory: d.settings.territory || null,
        scan: { status: d.settings.scan_status, next: d.settings.next_scan, awards: d.settings.awards_status },
        report: d.report,
        srr: d.srr
          ? { active: d.srr.active, finished: d.srr.finished, next: d.srr.next ?? null, done: d.srr.done, total: d.srr.total, failures: d.srr.failures }
          : null,
        checks: d.checks.map((c) => ({ name: c.name, result: cut(c.result, 160), next_run: c.next_run })),
        drafts_pending: d.actions.filter((a) => a.status === 'pending').map((a) => ({ id: a.id, channel: a.channel, recipient: a.recipient, body: cut(a.body, 160) })),
        opportunities: { total: d.cases.length, latest: d.cases.slice(0, 8).map(summarizeCase) },
        upcoming_tenders: d.notices.filter((n) => n.upcoming && !n.queued).slice(0, 8).map((n) => ({ code: n.code, buyer: n.buyer, title: cut(n.title, 140), deadline: n.deadline })),
        integrations: { eco_crm: d.crm, brave_search: d.brave, catalogue: d.catalogue?.edition ?? null },
        roles: ROLE_NAMES,
      };
    }

    case 'commercial_ask_role': {
      const role = roleIndex(args.role);
      const question = textOf(args.question);
      if (question.length < 3 || question.length > 800) throw new Error('La domanda deve avere 3-800 caratteri');
      const result = await officeAction<{ detail?: string; answer?: string; text?: string }>(caller, { action: 'chat', role, question });
      const direct = result.answer ?? result.text;
      if (direct) return { role: ROLE_LABELS[role], question, answer: direct };
      // Il nodo salva la risposta nella memoria del ruolo: la rileggo.
      const d = await office(caller);
      const msgs = d.messages.filter((m) => m.role === role && m.question.trim() === question);
      const last = msgs.sort((a, b) => b.id - a.id)[0];
      return { role: ROLE_LABELS[role], question, answer: last?.answer ?? null, detail: result.detail ?? null };
    }

    case 'commercial_role_history': {
      const role = roleIndex(args.role);
      const d = await office(caller);
      const msgs = d.messages.filter((m) => m.role === role).sort((a, b) => b.id - a.id).slice(0, limitOf(args, 10));
      return { role: ROLE_LABELS[role], messages: msgs.map((m) => ({ question: m.question, answer: m.answer })) };
    }

    case 'commercial_list_opportunities': {
      const d = await office(caller);
      const decision = textOf(args.decision);
      const q = textOf(args.q);
      const rows = d.cases.filter((c) => (!decision || c.decision === decision) && matches(q, c.company, c.verdict, c.proposal));
      return { count: rows.length, opportunities: rows.slice(0, limitOf(args)).map(summarizeCase) };
    }

    case 'commercial_get_opportunity': {
      const d = await office(caller);
      const c = d.cases.find((x) => x.id === String(args.id));
      if (!c) return { error: 'Opportunita non trovata' };
      const drafts = d.actions.filter((a) => a.recipient === c.company || a.body.includes(c.company));
      return { ...c, drafts };
    }

    case 'commercial_review_opportunity':
      return officeAction(caller, { action: 'review', id: String(args.id), decision: args.decision, reason: textOf(args.reason) });

    case 'commercial_propose_draft':
      return officeAction(caller, {
        action: 'propose',
        id: String(args.id),
        channel: args.channel,
        recipient: textOf(args.recipient),
        body: textOf(args.body),
      });

    case 'commercial_list_drafts': {
      const d = await office(caller);
      const status = textOf(args.status) || 'pending';
      return { drafts: d.actions.filter((a) => status === 'all' || a.status === status) };
    }

    case 'commercial_decide_draft':
      return officeAction(caller, { action: 'decide', id: String(args.id), approve: args.approve === true, reason: textOf(args.reason) });

    case 'commercial_queue': {
      const d = await callCommercial<Cases>('/api/commercial/cases', caller);
      const q = textOf(args.q);
      const rows = d.cases.filter((c) => matches(q, c.company));
      return {
        paused: d.paused,
        stats: d.stats ?? null,
        discovery: d.discovery ?? null,
        count: rows.length,
        cases: rows.slice(0, limitOf(args)).map((c) => ({
          id: c.id,
          company: c.company,
          step: c.step,
          weekly: c.weekly,
          due: c.due,
          updated: c.updated,
          attempts: c.attempts,
          error: c.error,
          last_note: cut(c.notes.at(-1), 240),
          sources: c.sources.slice(0, 3).map((s) => s.url),
        })),
      };
    }

    case 'commercial_add_companies': {
      const names = (Array.isArray(args.companies) ? args.companies : []).map(textOf).filter(Boolean).slice(0, 50);
      if (!names.length) throw new Error('Indica almeno un azienda');
      if (names.length === 1) {
        return callCommercial('/api/commercial/cases', caller, {
          body: { company: names[0], evidence: textOf(args.evidence), weekly: args.weekly === true },
        });
      }
      return officeAction(caller, { action: 'batch', names });
    }

    case 'commercial_queue_case': {
      const action = args.action === 'stop' ? 'stop' : 'retry';
      return callCommercial(`/api/commercial/cases/${encodeURIComponent(String(args.id))}/${action}`, caller, { method: 'POST' });
    }

    case 'commercial_tenders': {
      const d = await office(caller);
      const q = textOf(args.q);
      const lim = limitOf(args);
      return {
        scan: { status: d.settings.scan_status, next: d.settings.next_scan },
        notices: d.notices
          .filter((n) => matches(q, n.buyer, n.title, n.code))
          .slice(0, lim)
          .map((n) => ({ code: n.code, buyer: n.buyer, title: n.title, deadline: n.deadline, upcoming: n.upcoming, queued: n.queued, link: n.link })),
        awards: d.awards
          .filter((a) => matches(q, a.title, a.code, a.buyer, a.winners, a.cigs, a.contacts?.city ?? []))
          .slice(0, lim)
          .map((a) => ({ code: a.code, buyer: a.buyer, title: a.title, published: a.published, winners: a.winners, queued: a.queued, cigs: a.cigs, contacts: a.contacts })),
      };
    }

    case 'commercial_assign': {
      if (args.type === 'award') {
        if (!textOf(args.company)) throw new Error('Per type=award indica company (vincitore)');
        return officeAction(caller, { action: 'award', code: textOf(args.code), company: textOf(args.company) });
      }
      return officeAction(caller, { action: 'notice', code: textOf(args.code) });
    }

    case 'commercial_search': {
      const query = textOf(args.query);
      if (!query) throw new Error('Query mancante');
      const path = args.source === 'crm' ? '/api/commercial/crm/search' : '/api/commercial/research';
      return callCommercial(path, caller, { body: { query } });
    }

    case 'commercial_market_intel':
      return officeAction(caller, { action: 'intel', query: textOf(args.query) });

    case 'commercial_brief':
      return callCommercial('/api/commercial/brief', caller, {
        body: { instruction: textOf(args.instruction), evidence: textOf(args.evidence).slice(0, 10_000) },
        timeoutMs: 95_000,
      });

    case 'commercial_catalogue': {
      const d = await office(caller);
      if (!d.catalogue) return { error: 'Catalogo non disponibile su questo nodo' };
      const q = textOf(args.q);
      return {
        edition: d.catalogue.edition,
        products: d.catalogue.products.filter((p) => matches(q, Object.values(p))),
      };
    }

    case 'commercial_followups':
      return officeAction(caller, { action: 'followups' });

    case 'commercial_log': {
      const d = await office(caller);
      const q = textOf(args.q);
      return { events: d.events.filter((e) => matches(q, e.company, e.action, e.detail)).slice(0, limitOf(args)) };
    }

    case 'commercial_srr_dossier': {
      const d = await office(caller);
      if (!d.srr) return { error: 'Priorita SRR non presente su questo nodo' };
      return { ...d.srr, markdown: cut(d.srr.markdown, 60_000) };
    }

    case 'commercial_set_directive': {
      const d = await office(caller);
      const s = d.settings;
      const pick = (k: 'goal' | 'territory' | 'knowledge') => (typeof args[k] === 'string' ? (args[k] as string).trim() : s[k] ?? '');
      return officeAction(caller, {
        action: 'settings',
        revision: s.revision,
        goal: pick('goal'),
        territory: pick('territory'),
        knowledge: pick('knowledge'),
      });
    }

    case 'commercial_control': {
      switch (args.action) {
        case 'scan':
          return officeAction(caller, { action: 'scan' });
        case 'start_srr':
          return officeAction(caller, { action: 'srr' });
        case 'search_now':
          return callCommercial('/api/commercial/cases/now', caller, { method: 'POST' });
        case 'discovery_on':
        case 'discovery_off':
          return callCommercial('/api/commercial/cases/discovery', caller, { body: { enabled: args.action === 'discovery_on' } });
        case 'pause':
        case 'resume':
          return callCommercial(`/api/control/${args.action}`, caller, { method: 'POST' });
        default:
          throw new Error('Comando non valido');
      }
    }
  }
  throw new Error(`Tool sconosciuto: ${name}`);
}
