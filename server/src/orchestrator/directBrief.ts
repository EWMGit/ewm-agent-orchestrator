import type { Pool, PoolClient } from 'pg';
import { romeDate } from './romeDate.js';
import { cards } from './upkeep.js';

type Db = Pool | PoolClient;
const short = (v: string, len = 155) => v.replace(/\s+/gu, ' ').trim().slice(0, len);
export async function directBrief(db: Db, question: string) {
  const q = question.trim();
  const match = /^scheda(?:\s*:\s*|\s+)(.+)$/iu.exec(q);
  if (match) {
    const name = match[1].trim();
    if (name.length < 2 || name.length > 180)
      return 'Indica almeno due caratteri della denominazione, fino a 180.';
    const exact = await db.query(
      'SELECT company FROM sales_upkeep WHERE active AND label=lower(trim($1)) LIMIT 1',
      [name],
    );
    const page = await cards(db, name, 0);
    if (!page.rows.length)
      return 'Nessuna scheda attiva con questa denominazione. Prova con una parte del nome.';
    if (!exact.rowCount && page.rows.length > 1)
      return [
        'Più risultati. Scrivi «Scheda» seguito dalla denominazione completa.',
        ...page.rows.map((x) => '• ' + x.company),
        ...(page.more ? ['Altri risultati disponibili. Restringi la ricerca.'] : []),
      ].join('\n');
    const row = exact.rowCount ? (await cards(db, name, 0, true)).rows[0] : page.rows[0];
    if (!row) return 'Scheda in aggiornamento. Riprova.';
    const lines = [row.company + ' · raggruppamento per denominazione'];
    for (const item of row.items.slice(0, 6)) {
      const who = item.kind === 'crm' ? 'Mimmo' : item.kind === 'lei' ? 'Laura' : 'Maria';
      const date = item.checked ? ' · ' + romeDate(new Date(item.checked)) : '';
      lines.push(who + date + ' — ' + (item.summary ? short(item.summary, 330) : 'Controllo in coda.'));
      if (item.citation) lines.push('Estratto · ' + short(item.citation, 220));
      if (item.source) lines.push(item.source);
      if (!item.due) lines.push('Verifica sospesa in attesa di nuovi elementi.');
    }
    if (row.items.length > 6) lines.push('Altri riscontri nella scheda completa.');
    return lines.join('\n');
  }
  if (!/^(?:roberto[, ]+)?(?:riepilogo|rientro|cosa devo decidere)\??$/iu.test(q)) return null;
  const days = /rientro/i.test(q) ? 7 : 1;
  return digest(db, days);
}

export async function digest(db: Db, days: 1 | 7) {
  const today = romeDate();
  const {
    rows: [data],
  } = await db.query(
    `WITH changes AS (
  SELECT DISTINCT j.id,j.label FROM sales_upkeep_changes h JOIN sales_upkeep j ON j.id=h.work_id
  WHERE j.active AND j.state='confirmed' AND h.state='confirmed' AND h.recorded>=now()-$1::int*interval '24 hours'
 ), choices AS (
 SELECT a.recipient,a.channel,a.created,n.deadline,n.code FROM sales_actions a JOIN commercial_cases c ON c.id=a.case_id
 LEFT JOIN sales_notices n ON n.code=c.notice
 WHERE NOT a.internal AND a.status='pending' AND c.step=5 AND c.decision='review'
 AND (c.notice IS NULL OR n.deadline>$2::date))
 SELECT (SELECT count(*) FROM changes) AS facts,(SELECT count(DISTINCT label) FROM changes) AS companies,
 (SELECT count(*) FROM choices) AS total,
 (SELECT json_agg(x) FROM (SELECT recipient,channel,deadline::text AS day,code FROM choices ORDER BY deadline ASC NULLS LAST,created LIMIT 5) x) AS choices,
 (SELECT count(*) FROM sales_crm_drafts WHERE archived IS NULL) AS drafts,
 (SELECT json_agg(x) FROM (SELECT buyer,code,deadline::text AS day FROM sales_notices WHERE queued AND deadline BETWEEN $2::date AND $2::date+2 ORDER BY deadline,code LIMIT 3) x) AS upcoming,
 (SELECT count(*) FROM sales_upkeep WHERE active AND state='queued') AS waiting`,
    [days, today],
  );
  const out = [
    'Roberto · ' + (days === 1 ? 'Ultime 24 ore' : 'Ultimi 7 giorni') + ' · ' + today,
    +data.total ? 'Decisioni in Approvazioni · ' + data.total : 'Nessuna decisione in Approvazioni.',
    ...((data.choices ?? []) as any[]).map(
      (a, i) =>
        i +
        1 +
        '. ' +
        short(a.recipient, 80) +
        ' · ' +
        a.channel +
        (a.code ? ' · TED ' + a.code + ' · ' + a.day : ''),
    ),
    ...(+data.drafts ? ['Bozze CRM ancora aperte · ' + data.drafts] : []),
    data.facts +
      ' riscontri documentati nuovi o aggiornati su ' +
      data.companies +
      ' denominazioni. Controlli in coda · ' +
      data.waiting +
      '.',
  ];
  if (data.upcoming?.length)
    out.push(
      'Avvisi in esame entro dopodomani · verificare orari e proroghe',
      ...data.upcoming.map((a: any) => a.day + ' · ' + short(a.buyer, 80) + ' · TED ' + a.code),
    );
  return out.join('\n');
}
