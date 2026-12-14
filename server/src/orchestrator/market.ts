import { romeDate } from './romeDate.js';
import { execFile } from 'node:child_process';
import type { PoolClient } from 'pg';
import { getConfig } from '../config.js';

export const tedLink = (code: string) => 'https://ted.europa.eu/it/notice/' + code + '/html';
export function parseNotices(rows: any[], today: string) {
  return rows.flatMap((n) => {
    const code = n['publication-number'],
      buyer = n['buyer-name']?.ita?.[0],
      title = n['title-proc']?.ita;
    if (
      !/^\d{1,8}-\d{4}$/.test(code) ||
      typeof buyer !== 'string' ||
      typeof title !== 'string' ||
      n['notice-type'] !== 'cn-standard'
    )
      return [];
    const deadlines = (n['deadline-receipt-tender-date-lot'] ?? [])
      .map((d: string) => d.slice(0, 10))
      .filter((d: string) => /^\d{4}-\d\d-\d\d$/.test(d))
      .sort();
    return [
      {
        code,
        buyer: buyer.slice(0, 160),
        title: title.slice(0, 500),
        description: String(n['description-proc']?.ita ?? '').slice(0, 1500),
        published: n['publication-date'].slice(0, 10),
        deadline: deadlines.find((d: string) => d >= today) ?? deadlines.at(-1) ?? null,
        link: tedLink(code),
      },
    ];
  });
}
export async function tedSearch() {
  const today = romeDate();
  const since = romeDate(new Date(), -30).replaceAll('-', '');
  const r = await fetch('https://api.ted.europa.eu/v3/notices/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(16000),
    body: JSON.stringify({
      query:
        'buyer-country = ITA AND classification-cpv IN (90511000 90511100 90511200 90511300 90512000) AND notice-type = cn-standard AND publication-date >= ' +
        since,
      fields: [
        'publication-number',
        'buyer-name',
        'title-proc',
        'description-proc',
        'publication-date',
        'deadline-receipt-tender-date-lot',
        'notice-type',
      ],
      limit: 100,
      page: 1,
      scope: 'ALL',
    }),
  });
  if (!r.ok) throw Error('TED ' + r.status);
  return parseNotices(((await r.json()) as any).notices, today);
}
export async function scanMarket(db: PoolClient, report: (s: string) => void, search = tedSearch) {
  const office = (
    await db.query('SELECT * FROM sales_office WHERE id=1 AND next_scan<=now() FOR UPDATE SKIP LOCKED')
  ).rows[0];
  if (!office || !(await db.query('SELECT enabled FROM commercial_discovery WHERE id=1')).rows[0].enabled)
    return false;
  report('Ricerca gare · TED Italia');
  let notices;
  try {
    notices = await search();
  } catch {
    await db.query(
      "UPDATE sales_office SET next_scan=now()+interval '1 hour',scan_status='TED non raggiungibile, nuovo tentativo tra un’ora'",
    );
    return true;
  }
  for (const n of notices)
    await db.query(
      `INSERT INTO sales_notices(code,buyer,title,description,published,deadline,link)
 VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(code) DO UPDATE SET checked=now(),deadline=excluded.deadline,description=excluded.description,title=excluded.title`,
      [n.code, n.buyer, n.title, n.description, n.published, n.deadline, n.link],
    );
  let status = notices.length + ' avvisi italiani consultati';
  const candidate = (
    await db.query(
      `SELECT * FROM sales_notices n WHERE NOT queued AND deadline>=(now() AT TIME ZONE 'Europe/Rome')::date AND checked>=now() AND published>=current_date-30
 AND ($1='' OR strpos(lower(buyer||' '||title||' '||description),lower($1))>0)
 AND NOT EXISTS(SELECT 1 FROM commercial_cases c WHERE lower(c.company)=lower(n.buyer) AND (step<5 OR weekly))
 ORDER BY deadline,published DESC LIMIT 1`,
      [office.territory],
    )
  ).rows[0];
  if (candidate && !(await db.query('SELECT paused FROM system_settings WHERE id=1')).rows[0].paused) {
    const inserted = await queueNotice(db, candidate);
    if (inserted) status += ' · in coda ' + candidate.code;
  }
  await db.query("UPDATE sales_office SET next_scan=now()+interval '2 hours',scan_status=$1", [status]);
  await db.query("INSERT INTO sales_events(actor,action,detail) VALUES ('Ricerca','TED',$1)", [status]);
  return true;
}
export async function queueNotice(db: Pick<PoolClient, 'query'>, n: any) {
  const r = await db.query(
    `WITH added AS (INSERT INTO commercial_cases(company,evidence,notice,sources,priority)
 SELECT buyer,left(title||E'\\n'||description,1700),code,$2,2 FROM sales_notices WHERE code=$1 AND NOT queued AND deadline>=(now() AT TIME ZONE 'Europe/Rome')::date
 ON CONFLICT DO NOTHING RETURNING notice)
 UPDATE sales_notices SET queued=true WHERE code IN (SELECT notice FROM added)`,
    [
      n.code,
      JSON.stringify([
        {
          title: n.title,
          url: n.link,
          description: 'Avviso TED ' + n.code + ' · verificare rettifiche e singoli lotti',
        },
      ]),
    ],
  );
  return Boolean(r.rowCount);
}
export async function pdfText(data: Buffer) {
  if (data.length > 8000000 || data.subarray(0, 5).toString() !== '%PDF-') throw Error('PDF non valido');
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      'pdftotext',
      ['-f', '1', '-l', '80', '-enc', 'UTF-8', '-', '-'],
      {
        timeout: 12000,
        maxBuffer: 1600000,
        env: { PATH: process.env.PATH, LANG: 'C.UTF-8' },
        ...(process.getuid?.() === 0 ? { uid: 65534, gid: 65534 } : {}),
      },
      (err, out) => {
        if (err || !out.trim()) return reject(Error('PDF senza testo leggibile'));
        const lines = out
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const hits = lines.filter((l) =>
          /rfid|tarip|centro di raccolta|scadenza|termine|software|digitalizz|tracciabilit|informatizz|arera|pesatur|applicazion/i.test(
            l,
          ),
        );
        resolve([...new Set([...hits, ...lines])].join('\n').replaceAll('\0', '').slice(0, 1600));
      },
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(data);
  });
}
export async function noticePdf(code: string) {
  if (!/^\d{1,8}-\d{4}$/.test(code)) throw Error('Codice TED');
  const r = await fetch(tedLink(code).replace('/html', '/pdf'), {
    redirect: 'error',
    signal: AbortSignal.timeout(16000),
  });
  if (!r.ok || !r.body) throw Error('PDF TED');
  const reader = r.body.getReader(),
    chunks: Buffer[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 8000000) {
      await reader.cancel();
      throw Error('PDF grande');
    }
    chunks.push(Buffer.from(value));
  }
  return pdfText(Buffer.concat(chunks));
}
export async function webSources(company: string) {
  const key = getConfig().BRAVE_SEARCH_API_KEY;
  if (!key) return [];
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.search = new URLSearchParams({
    q: company + ' igiene urbana raccolta rifiuti',
    country: 'IT',
    search_lang: 'it',
    count: '4',
  }).toString();
  const r = await fetch(url, {
    headers: { 'X-Subscription-Token': key },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw Error('Brave');
  const rows = ((await r.json()) as any).web?.results ?? [];
  return rows
    .filter((s: any) => /^https:\/\//.test(s.url))
    .slice(0, 4)
    .map((s: any) => ({
      title: String(s.title).slice(0, 160),
      url: s.url,
      description: String(s.description ?? '').slice(0, 300),
    }));
}
