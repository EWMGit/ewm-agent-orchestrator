import type { Pool, PoolClient } from 'pg';
import { contactHistory, readContacts, searchGleif } from './commercialSources.js';
import { noticePdf, tedLink } from './market.js';
import { romeDate } from './romeDate.js';
import { selectProducts } from './products.js';

type Db = Pool | PoolClient;
type Work = {
  id: string;
  company: string;
  kind: 'document' | 'lei' | 'crm';
  ref: string;
  case_id: string;
  attempts: number;
  summary?: string;
  state: string;
  source?: string;
  citation?: string;
};
type Result = {
  state: 'confirmed' | 'hint' | 'gap' | 'unavailable';
  summary: string;
  source?: string;
  citation?: string;
};
const sources = { contacts: readContacts, history: contactHistory, search: searchGleif, pdf: noticePdf };
const owners = {
  document: 'Maria · Avvisi e requisiti',
  lei: 'Laura · Registro imprese',
  crm: 'Mimmo · Storico CRM',
};

export async function syncUpkeep(db: Db) {
  const removed = await db.query(`UPDATE sales_upkeep j SET active=false
    WHERE active AND NOT EXISTS(SELECT 1 FROM sales_upkeep_needed n WHERE (j.label,j.kind,j.ref)=(n.label,n.kind,n.ref))`);
  await db.query(`INSERT INTO sales_upkeep AS j(label,company,case_id,kind,ref,version)
    SELECT label,company,case_id,kind,ref,version FROM sales_upkeep_needed
    ON CONFLICT(label,kind,ref) DO UPDATE SET active=true,case_id=excluded.case_id,company=excluded.company,
    version=excluded.version,due=now(),attempts=0,state='queued',summary=null,citation=null,source=null,checked=null
    WHERE NOT j.active OR j.version<>excluded.version OR j.case_id<>excluded.case_id`);
  return removed.rowCount;
}

// Cache only the first public TED extract, never case notes or per-lot conclusions.
export async function sharedPdf(db: Db, code: string, read = noticePdf) {
  if (!/^\d{1,8}-\d{4}$/.test(code)) return '';
  const row = (
    await db.query(
      `SELECT md5(jsonb_build_array(n.title,n.description,n.deadline,a.title,a.winners)::text) AS version
    FROM (SELECT $1::text AS code) k LEFT JOIN sales_notices n USING(code) LEFT JOIN sales_awards a USING(code)`,
      [code],
    )
  ).rows[0];
  const cached = await db.query(
    `UPDATE sales_document_cache SET hits=hits+1
    WHERE code=$1 AND version=$2 AND checked>now()-interval '7 days' RETURNING excerpt`,
    [code, row.version],
  );
  if (cached.rowCount) return cached.rows[0].excerpt as string;
  const text = await read(code).catch(() => '');
  if (!/^p\. \d+ · /m.test(text)) return '';
  await db.query(
    `INSERT INTO sales_document_cache(code,version,excerpt) VALUES($1,$2,$3)
    ON CONFLICT(code) DO UPDATE SET version=excluded.version,excerpt=excluded.excerpt,checked=now()`,
    [code, row.version, text],
  );
  return text;
}

async function inspect(db: Db, j: Work, tools: typeof sources): Promise<Result> {
  const same = (name: string) => name?.trim().toLowerCase() === j.company.trim().toLowerCase();
  if (j.kind === 'crm') {
    const matches = await tools.contacts(j.company).catch(() => null);
    if (!matches) return { state: 'unavailable', summary: 'Eco CRM non raggiungibile' };
    const exact = matches.filter((m) => same(m.title));
    if (matches.length >= 20 || exact.length !== 1)
      return {
        state: 'gap',
        summary: !matches.length
          ? 'Nessun riscontro per nome in Eco CRM'
          : 'Risultati parziali o ambigui. Nessun collegamento automatico.',
      };
    const card = await tools.history(exact[0].id).catch(() => null);
    if (!card || !same(card.title)) return { state: 'unavailable', summary: 'Scheda CRM da ricontrollare' };
    const r = card.relationship;
    const past =
      card.timeline?.filter(
        (x: { kind: string; day: string }) => x.kind === 'activity' && x.day <= romeDate(),
      ) ?? [];
    return {
      state: 'hint',
      summary:
        'Un solo nome coincidente, identità da confermare. ' +
        (r
          ? 'Follow-up aperti ' + r.pending + (r.next_due ? ' · prima scadenza ' + r.next_due : '') + '. '
          : '') +
        (past.length
          ? 'Ultima attività registrata ' + past[0].day + '.'
          : card.timeline
            ? 'Nessuna attività nello storico consultato.'
            : 'Cronologia non disponibile.'),
      source: 'Eco CRM · sola lettura',
    };
  }
  if (j.kind === 'lei') {
    const rows = await tools.search(j.company).catch(() => null);
    if (!rows) return { state: 'unavailable', summary: 'Registro GLEIF non disponibile' };
    const exact = rows.filter((x) => same(x.title));
    const hit = exact[0];
    if (
      rows.length >= 8 ||
      exact.length !== 1 ||
      !/^https:\/\/search\.gleif\.org\/#\/record\/[A-Z0-9]{20}$/.test(hit.url) ||
      !hit.description.includes('· IT · ACTIVE ·') ||
      !hit.description.endsWith('LEI ' + hit.url.slice(-20))
    )
      return {
        state: 'gap',
        summary: 'Nessuna corrispondenza univoca attiva nei risultati GLEIF consultati.',
      };
    return {
      state: 'confirmed',
      summary: 'Denominazione nel registro GLEIF · ' + hit.description,
      source: hit.url,
      citation: hit.title,
    };
  }
  const doc = (
    await db.query(
      `SELECT c.notice,c.award,n.buyer,n.deadline::text AS deadline,a.winners,a.buyer AS authority,
    a.anac_link,coalesce(n.title,a.title) AS title,coalesce(n.published,a.published)::text AS publication
    FROM commercial_cases c LEFT JOIN sales_notices n ON n.code=c.notice LEFT JOIN sales_awards a ON a.code=c.award WHERE c.id=$1`,
      [j.case_id],
    )
  ).rows[0];
  const valid = doc?.notice === j.ref ? same(doc.buyer) : doc?.award === j.ref && doc.winners?.some(same);
  const isTed = /^\d{1,8}-\d{4}$/.test(j.ref);
  if (
    !valid ||
    (!isTed && !/^https:\/\/pubblicitalegale\.anticorruzione\.it\/bandi\/[a-z0-9-]+$/i.test(doc.anac_link))
  )
    return { state: 'gap', summary: 'Ruolo da verificare nella fonte originale.' };
  const text = isTed ? await sharedPdf(db, j.ref, tools.pdf) : '';
  const lines = text.split('\n').filter((l) => /^p\. \d+ · /.test(l));
  const caution = lines.find((l) => /rettific|sospes|prorog|revocat|annullat/i.test(l));
  const technical = lines.find((l) =>
    /rfid|tarip|pesatur|software|tracciabilit|digitalizz|gestionale|contact.center/i.test(l),
  );
  const excerpt = caution || technical || lines.find((l) => /durata|lotto|termine|aggiudicatar/i.test(l));
  const product =
    technical && !caution && !/\b(non|senza|nessun[oa]?|esclus[oaie])\b/i.test(technical)
      ? selectProducts(technical, 1)[0]
      : undefined;
  const role = doc.notice
    ? 'Committente indicato nell’avviso. ' +
      (doc.deadline
        ? 'Termine riportato ' + doc.deadline + '. Ricontrollare lotti e proroghe.'
        : 'Termine da verificare.')
    : 'Operatore elencato nell’esito di ' +
      doc.authority +
      '. Lotto, durata e gestione effettiva da accertare.';
  return {
    state: 'confirmed',
    summary:
      j.ref +
      ' · ' +
      doc.publication +
      ' · ' +
      role +
      (caution
        ? ' Verificare eventuali rettifiche.'
        : product && product.id !== 'EWM'
          ? ' Da approfondire per il documento · ' + product.name + '.'
          : ''),
    source: isTed ? tedLink(j.ref) : doc.anac_link,
    citation: (excerpt || doc.title).slice(0, 350),
  };
}

export async function upkeepStep(db: PoolClient, report: (label: string) => void, tools = sources) {
  const gate =
    await db.query(`SELECT id FROM commercial_discovery WHERE id=1 AND enabled AND upkeep_due<=now()
    AND NOT (SELECT paused FROM system_settings WHERE id=1) FOR UPDATE SKIP LOCKED`);
  if (!gate.rowCount) return false;
  const removed = await syncUpkeep(db);
  const j = (
    await db.query<Work>(`SELECT * FROM sales_upkeep WHERE active AND due<=now()
    ORDER BY EXISTS(SELECT 1 FROM sales_notices n WHERE n.code=sales_upkeep.ref
      AND n.deadline BETWEEN (now() AT TIME ZONE 'Europe/Rome')::date AND (now() AT TIME ZONE 'Europe/Rome')::date+7) DESC,
      due,label,id LIMIT 1 FOR UPDATE SKIP LOCKED`)
  ).rows[0];
  if (!j) return !!removed;
  report(owners[j.kind] + ' · ' + j.company);
  const result = await inspect(db, j, tools);
  const gap = result.state === 'gap' || result.state === 'unavailable';
  const attempts = gap ? j.attempts + 1 : 0;
  const delay = gap
    ? attempts >= 2
      ? null
      : 60
    : j.kind === 'crm'
      ? 1440
      : j.kind === 'lei'
        ? 43200
        : 10080;
  const values = [j.id, result.state, result.summary, result.source ?? null, result.citation ?? null];
  await db.query(
    `UPDATE sales_upkeep SET checked=now(),state=$2,summary=$3,source=$4,citation=$5,
    attempts=$6,due=now()+$7::int*interval '1 minute' WHERE id=$1`,
    [...values, attempts, delay],
  );
  if (
    result.summary !== j.summary ||
    result.state !== j.state ||
    result.source !== (j.source ?? undefined) ||
    result.citation !== (j.citation ?? undefined)
  ) {
    await db.query(
      'INSERT INTO sales_upkeep_changes(work_id,state,summary,source,citation) VALUES($1,$2,$3,$4,$5)',
      values,
    );
    await db.query(
      "INSERT INTO sales_events(case_id,actor,action,detail) VALUES($1,$2,'Scheda azienda',$3)",
      [j.case_id, owners[j.kind], result.summary],
    );
  }
  await db.query(
    "UPDATE commercial_discovery SET upkeep_due=clock_timestamp()+interval '100 seconds' WHERE id=1",
  );
  return true;
}

export async function upkeepOverview(db: Db) {
  return (
    await db.query(`SELECT count(DISTINCT label)::int AS companies,
    count(*) FILTER(WHERE state='confirmed')::int AS confirmed,
    count(*) FILTER(WHERE state='hint')::int AS hints,
    count(*) FILTER(WHERE state='queued')::int AS queued,
    count(*) FILTER(WHERE state IN ('gap','unavailable'))::int AS gaps,
    count(*) FILTER(WHERE due IS NULL)::int AS parked,
    (SELECT count(*)::int FROM sales_actions WHERE internal) AS reclassified,
    (SELECT coalesce(sum(hits),0)::int FROM sales_document_cache) AS reused,
    (SELECT count(*)::int FROM sales_upkeep_changes WHERE recorded>now()-interval '24 hours' AND state='confirmed') AS changes,
    (SELECT max(checked) FROM sales_upkeep WHERE active) AS last
    FROM sales_upkeep WHERE active`)
  ).rows[0];
}
export async function cards(db: Db, q: string, offset: number, exact=false) {
  const { rows } = await db.query(
    `WITH page AS (
    SELECT label,max(company) company,max(checked) last FROM sales_upkeep
    WHERE active AND CASE WHEN $3::boolean THEN label=lower(trim($1)) ELSE strpos(label,lower(trim($1)))>0 END GROUP BY label
    ORDER BY last DESC NULLS LAST,label LIMIT 11 OFFSET $2)
    SELECT p.*, (SELECT json_agg(t) FROM (SELECT j.kind,j.ref,j.state,j.summary,j.source,j.citation,j.checked,j.due,
      (SELECT json_agg(h) FROM (SELECT recorded,summary,state,source,citation FROM sales_upkeep_changes WHERE work_id=j.id ORDER BY id DESC LIMIT 4) h) history
      FROM sales_upkeep j WHERE j.label=p.label AND active ORDER BY j.kind,j.ref) t) items,
      (SELECT json_agg(a.body) FROM sales_actions a JOIN commercial_cases c ON a.case_id=c.id
         WHERE a.internal AND lower(trim(c.company))=p.label) AS previous
    FROM page p ORDER BY last DESC NULLS LAST,label`,
    [q, offset,exact],
  );
  return { rows: rows.slice(0, 10), more: rows.length > 10 };
}
