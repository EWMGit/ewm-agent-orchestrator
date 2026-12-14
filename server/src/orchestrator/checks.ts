import type { PoolClient } from 'pg';
import { createHash } from 'node:crypto';
import { openFollowups, crmConfigured } from './commercialSources.js';

const sites = [
  'https://www.sikuel.it/soluzioni/software-gestione-rifiuti/',
  'https://www.innovambiente.it/',
  'https://www.nextechs.it/wms/',
  'https://www.junkerapp.it/',
];
async function inspect(url: string, history: Record<string, string>) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(9000), redirect: 'error' });
    if (!response.ok || !response.body) throw Error();
    const reader = response.body.getReader(),
      pieces: Buffer[] = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1200000) {
        await reader.cancel();
        throw Error();
      }
      pieces.push(Buffer.from(value));
    }
    const body = Buffer.concat(pieces)
      .toString()
      .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (body.length < 300) throw Error();
    const hash = createHash('sha256').update(body).digest('hex');
    const label = !history[url]
      ? 'prima lettura'
      : history[url] === hash
        ? 'invariata'
        : 'testo cambiato, verificare';
    history[url] = hash;
    const terms = ['rfid', 'tarip', 'pesatura', 'flotta', 'centri di raccolta', 'segnalazioni'].filter((t) =>
      body.toLowerCase().includes(t),
    );
    return url + ' · ' + label + ' · ' + terms.join(', ');
  } catch {
    return url + ' · lettura non riuscita';
  }
}
export async function officeCheck(
  db: PoolClient,
  report: (s: string) => void,
  read = async () => {
    if (!crmConfigured()) throw Error();
    return openFollowups();
  },
) {
  const job = (
    await db.query(
      'SELECT * FROM sales_checks WHERE next_run<=now() AND (SELECT enabled FROM commercial_discovery WHERE id=1) ORDER BY next_run,minutes LIMIT 1 FOR UPDATE SKIP LOCKED',
    )
  ).rows[0];
  if (!job) return false;
  report(job.name);
  let result = '';
  if (job.name === 'Follow-up CRM') {
    try {
      const rows = await read();
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
      result =
        'Prime 30 posizioni per scadenza · ' +
        rows.length +
        ' con attività aperte, ' +
        rows.filter((r) => r.next_due && r.next_due.slice(0, 10) <= today).length +
        ' da controllare entro oggi. Vedi Follow-up.';
    } catch {
      result = 'Lettura CRM non disponibile. Riprova al prossimo controllo.';
    }
  } else if (job.name === 'Concorrenti') {
    result = (await Promise.all(sites.map((url) => inspect(url, job.history)))).join('\n');
  } else if (job.name === 'Opportunità') {
    const expired = await db.query(
      `UPDATE sales_actions SET status='cancelled',reviewed=now(),reason='Termine TED raggiunto o assente' WHERE status='pending' AND case_id IN (SELECT c.id FROM commercial_cases c JOIN sales_notices n ON n.code=c.notice WHERE n.deadline<=current_date OR n.deadline IS NULL)`,
    );
    const soon = await db.query(
      `SELECT code FROM sales_notices WHERE queued AND deadline>current_date AND deadline<=current_date+7 ORDER BY deadline LIMIT 10`,
    );
    const pending = await db.query("SELECT count(*) FROM sales_actions WHERE status='pending'");
    result =
      pending.rows[0].count +
      ' proposte in attesa · ' +
      expired.rowCount +
      ' ritirate per termine · gare in coda entro 7 giorni: ' +
      (soon.rows.map((n) => n.code).join(', ') || 'nessuna');
  } else {
    const { rows } = await db.query(
      `SELECT CASE WHEN notice IS NULL THEN 'Aziende' ELSE 'Gare TED' END AS source,count(*)::int AS total,count(*) FILTER(WHERE decision='review')::int AS ready,count(*) FILTER(WHERE decision='blocked')::int AS blocked FROM commercial_cases WHERE created>=now()-interval '7 days' GROUP BY 1 ORDER BY ready DESC`,
    );
    result =
      rows
        .map(
          (r) =>
            r.source + ' · ' + r.total + ' pratiche, ' + r.ready + ' da valutare, ' + r.blocked + ' bloccate',
        )
        .join('\n') +
      '\n' +
      (rows.some((r) => r.blocked > r.ready)
        ? 'Riesaminare le fonti delle pratiche bloccate prima di ampliare il territorio.'
        : rows[0]?.ready
          ? 'Dare priorità alle proposte da valutare di ' + rows[0].source
          : 'Rivedere la direttiva e la copertura territoriale se non emergono opportunità.');
  }
  await db.query(
    "UPDATE sales_checks SET checked=now(),next_run=now()+minutes*interval '1 minute',result=$2,history=$3 WHERE name=$1",
    [job.name, result, job.history],
  );
  await db.query("INSERT INTO sales_events(actor,action,detail) VALUES ('Ufficio',$1,$2)", [
    job.name,
    result,
  ]);
  return true;
}
