import type { PoolClient } from 'pg';
import { tedLink } from './market.js';
const ipa = 'https://indicepa.gov.it/ipa-dati/api/3/action/datastore_search';
const resource = 'b0aa1f6c-f135-4c8a-b416-396fed4e1a5d';
const clean = (v: unknown, n = 180) =>
  typeof v === 'string'
    ? v
        .replace(/[\x00-\x1f]/g, ' ')
        .trim()
        .slice(0, n)
    : '';
const list = (v: any): string[] =>
  Array.isArray(v) ? [...new Set(v.map((x) => clean(x)).filter(Boolean))] : [];
export const cigs = (text: string) => [
  ...new Set(
    Array.from(text.matchAll(/\bCIG\s*[:.\-–]?\s*([A-Z0-9]{10})\b/gi), (m) => m[1].toUpperCase()).filter(
      (x) => /\d/.test(x),
    ),
  ),
];
async function read(url: string, init: RequestInit = {}, max = 4000000) {
  const r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10500) });
  if (!r.ok || !r.body) throw Error('Fonte non disponibile');
  const reader = r.body.getReader(),
    pieces: Buffer[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw Error('Dimensione');
    }
    pieces.push(Buffer.from(value));
  }
  return Buffer.concat(pieces).toString();
}
export function parseAwards(rows: any[]) {
  return rows.flatMap((n) => {
    const code = clean(n['publication-number']),
      published = clean(n['publication-date'], 10);
    const buyer = list(n['buyer-name']?.ita).join(' / ').slice(0, 320),
      title = clean(n['title-proc']?.ita, 750);
    const winners = list(n['winner-name']?.ita).filter((x) => x.length >= 2 && !x.includes('@'));
    if (
      !/^\d{1,8}-\d{4}$/.test(code) ||
      !/^\d{4}-\d\d-\d\d$/.test(published) ||
      !buyer ||
      !title ||
      !winners.length
    )
      return [];
    const contacts =
      winners.length === 1 && list(n['winner-identifier']).length <= 1
        ? {
            office: list(n['winner-contact-point']),
            email: list(n['winner-email']).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)),
            city: list(n['winner-city']),
            site: list(n['winner-internet-address']),
          }
        : null;
    return [
      {
        code,
        published,
        buyer,
        title,
        winners,
        contacts,
        cigs: cigs(
          [
            title,
            clean(n['description-proc']?.ita, 6000),
            ...list(n['internal-identifier-lot']),
            ...list(n['title-lot']?.ita),
          ].join(' '),
        ),
      },
    ];
  });
}
export async function awards() {
  const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10).replaceAll('-', '');
  const found: ReturnType<typeof parseAwards> = [];
  for (let page = 1; page <= 4; page++) {
    const result = JSON.parse(
      await read(
        'https://api.ted.europa.eu/v3/notices/search',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query:
              'buyer-country = ITA AND classification-cpv IN (90511000 90511100 90511200 90511300 90512000) AND notice-type = can-standard AND publication-date >= ' +
              since,
            fields: [
              'publication-number',
              'buyer-name',
              'title-proc',
              'description-proc',
              'winner-name',
              'winner-email',
              'winner-contact-point',
              'winner-internet-address',
              'winner-city',
              'winner-identifier',
              'publication-date',
              'title-lot',
              'internal-identifier-lot',
            ],
            limit: 100,
            page,
            scope: 'ALL',
          }),
        },
        12000000,
      ),
    );
    if (result.timedOut || !Array.isArray(result.notices)) throw Error('TED');
    found.push(...parseAwards(result.notices));
    if (page * 100 >= result.totalNoticeCount || !result.notices.length) break;
  }
  return found;
}
export async function scanAwards(db: PoolClient, report: (s: string) => void, search = awards) {
  if (
    !(
      await db.query(
        'SELECT id FROM sales_office WHERE awards_due<=now() AND (SELECT enabled FROM commercial_discovery WHERE id=1)',
      )
    ).rowCount
  )
    return false;
  report('Ricerca gestori · aggiudicazioni TED');
  let rows;
  try {
    rows = await search();
  } catch {
    await db.query(
      "UPDATE sales_office SET awards_status='Lettura TED fallita. Dati precedenti conservati.',awards_due=now()+interval '30 minutes'",
    );
    return true;
  }
  for (const n of rows)
    await db.query(
      `INSERT INTO sales_awards(code,published,buyer,title,winners,contacts,cigs) VALUES ($1,$2,$3,$4,$5,$6,$7)
 ON CONFLICT(code) DO UPDATE SET checked=now(),buyer=excluded.buyer,title=excluded.title,winners=excluded.winners,contacts=excluded.contacts,cigs=excluded.cigs`,
      [n.code, n.published, n.buyer, n.title, n.winners, JSON.stringify(n.contacts), n.cigs],
    );
  const status =
    rows.length +
    ' avvisi con aggiudicatari · ' +
    new Set(rows.flatMap((n) => n.winners.map((w) => w.toLowerCase()))).size +
    ' denominazioni distinte';
  await db.query("UPDATE sales_office SET awards_due=now()+interval '2 hours',awards_status=$1", [status]);
  await db.query("INSERT INTO sales_events(actor,action,detail) VALUES ('Ricerca','Aggiudicazioni TED',$1)", [
    status,
  ]);
  return true;
}
export async function queueAward(db: PoolClient, code?: string, company?: string) {
  const a = (
    await db.query(
      `SELECT a.*,w AS company FROM sales_awards a CROSS JOIN unnest(winners) w CROSS JOIN sales_office o
 WHERE a.published>=current_date-90 AND (checked>now()-interval '6 hours' OR anac_link IS NOT NULL)
 AND (($1::text IS NOT NULL AND code=$1 AND w=$2) OR ($1 IS NULL AND (territory='' OR strpos(lower(buyer||' '||title||' '||w),lower(territory))>0)))
 AND NOT EXISTS(SELECT 1 FROM commercial_cases c WHERE lower(c.company)=lower(w) AND (c.award=a.code OR c.weekly OR c.step<5 OR ($1 IS NULL AND c.decision='archive')))
 ORDER BY published DESC,code,w LIMIT 1`,
      [code ?? null, company ?? null],
    )
  ).rows[0];
  if (!a) return false;
  const evidence =
    'Avviso di aggiudicazione ' +
    a.code +
    ' · ' +
    a.buyer +
    ' · ' +
    a.title +
    '. Operatore elencato: ' +
    a.company +
    '. Verificare lotti, raggruppamenti, efficacia e durata. Non presumere gestione attuale né autorizzazione al contatto.';
  const result = await db.query(
    'INSERT INTO commercial_cases(company,award,evidence,priority,sources) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',
    [
      a.company,
      a.code,
      evidence,
      code ? 4 : -1,
      JSON.stringify([
        { title: a.company, url: a.anac_link || tedLink(a.code), description: evidence.slice(0, 300) },
      ]),
    ],
  );
  if (!result.rowCount) return false;
  await db.query(
    "INSERT INTO sales_events(actor,action,detail,case_id) VALUES('Ricerca','Operatore da aggiudicazione',$1,$2)",
    [a.code + ' · ' + a.company, result.rows[0].id],
  );
  return true;
}
export async function offices(term: string) {
  const fetchUnits = async (q: string) => {
    const url = ipa + '?' + new URLSearchParams({ resource_id: resource, q, limit: '100' });
    const j = JSON.parse(await read(url));
    if (!j.success) throw Error();
    return j.result;
  };
  const first = await fetchUnits(term);
  const units = new Map<string, any>();
  for (const x of first.records) units.set(x.Codice_uni_uo, x);
  if (first.total > 100) {
    const more = await Promise.allSettled(
      ['ambiente', 'rifiuti', 'ecologia'].map((t) => fetchUnits(term + ' ' + t)),
    );
    for (const page of more)
      if (page.status === 'fulfilled') for (const x of page.value.records) units.set(x.Codice_uni_uo, x);
  }
  return [...units.values()]
    .filter((x: any) => /rifiut|igiene urbana|ambient|ecologi|raccolta differenziata/i.test(x.Descrizione_uo))
    .slice(0, 30)
    .map((x: any) => ({
      name: clean(x.Denominazione_ente),
      office: clean(x.Descrizione_uo),
      manager: clean([x.Nome_responsabile, x.Cognome_responsabile].filter(Boolean).join(' ')),
      mail: clean(x.Mail1),
      updated: clean(x.Data_aggiornamento),
      url:
        ipa +
        '?' +
        new URLSearchParams({
          resource_id: resource,
          filters: JSON.stringify({ Codice_uni_uo: x.Codice_uni_uo }),
        }),
    }));
}
export async function news(term: string) {
  const xml = await read(
    'https://news.google.com/rss/search?' +
      new URLSearchParams({
        q: '"' + term.replace(/["\r\n]/g, ' ') + '" rifiuti when:90d',
        hl: 'it',
        gl: 'IT',
        ceid: 'IT:it',
      }),
  );
  if (!xml.includes('<rss')) throw Error();
  return xml
    .split('<item>')
    .slice(1, 11)
    .flatMap((chunk) => {
      const field = (k: string) =>
        clean(chunk.split('<' + k + '>')[1]?.split('</' + k + '>')[0], 2000)
          .replaceAll('&amp;', '&')
          .replaceAll('&quot;', '"')
          .replaceAll('&#39;', "'");
      const title = field('title').slice(0, 240),
        url = field('link');
      return title && url.startsWith('https://news.google.com/rss/articles/')
        ? [{ title, url, description: 'Notizia da verificare · ' + field('pubDate') }]
        : [];
    });
}
