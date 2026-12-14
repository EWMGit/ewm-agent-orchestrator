import { queueAward } from './intelligence.js';
import type { PoolClient } from 'pg';
import { queueNotice } from './market.js';
import { searchGleif } from './commercialSources.js';

const terms = [
  'igiene urbana',
  'servizi ambientali',
  'raccolta rifiuti',
  'igiene ambientale',
  'gestione rifiuti',
  'servizi ecologici',
  'raccolta differenziata',
  'servizi di igiene',
  'nettezza urbana',
  'gestione ambientale',
  'servizi di raccolta',
  'smaltimento rifiuti',
  'trattamento rifiuti',
  'recupero rifiuti',
  'igiene del territorio',
  'servizi per l’ambiente',
];

export async function discover(db: PoolClient, search: typeof searchGleif, report: (role: string) => void) {
  const state = (
    await db.query(`SELECT d.*, d.next_run<=now() AS ready,lower(o.territory) AS area
 FROM commercial_discovery d JOIN sales_office o USING(id) WHERE d.id=1 AND enabled`)
  ).rows[0];
  if (!state) return false;
  const notice = (
    await db.query(
      `SELECT * FROM sales_notices n WHERE NOT queued AND deadline>=(now() AT TIME ZONE 'Europe/Rome')::date AND checked>now()-interval '3 hours' AND published>=current_date-30
 AND ($1='' OR strpos(lower(buyer||' '||title||' '||description),$1)>0)
 AND NOT EXISTS(SELECT 1 FROM commercial_cases c WHERE lower(c.company)=lower(n.buyer) AND (step<5 OR weekly))
 ORDER BY deadline,published DESC LIMIT 1`,
      [state.area],
    )
  ).rows[0];
  if (notice && (await queueNotice(db, notice))) {
    report('Ricerca proattiva · TED ' + notice.code);
    await db.query("INSERT INTO sales_events(actor,action,detail) VALUES ('Ricerca','Gara in coda',$1)", [
      notice.code + ' · ' + notice.buyer,
    ]);
    return true;
  }
  if (await queueAward(db)) {
    report('Ricerca proattiva · aggiudicatario');
    return true;
  }
  if (!state.ready) return false;
  const term = terms[state.cursor_no % terms.length],
    page = state.pages[term] ?? 1;
  const area = state.area;
  let rows: Awaited<ReturnType<typeof searchGleif>> = state.reserve;
  report('Ricerca autonoma · ' + term + ' · pagina ' + page);
  if (!rows.length) {
    try {
      rows = await search(term, page);
    } catch {
      await db.query(
        "UPDATE commercial_discovery SET outcome='GLEIF non disponibile, passo alle analisi interne',next_run=now()+interval '5 minutes',cursor_no=cursor_no+1 WHERE id=1",
      );
      return true;
    }
    state.pages[term] = rows.length === 8 ? page + 1 : 1;
  }
  let outcome = 'Nessuna nuova azienda per «' + term + '»';
  while (rows.length) {
    const row = rows.shift()!;
    const lei = row.url.split('/').pop();
    if (
      (area && !row.description.toLowerCase().includes(area)) ||
      !lei ||
      !/^[A-Z0-9]{20}$/.test(lei) ||
      !row.description.includes('· IT · ACTIVE ·') ||
      !row.title.toLowerCase().includes(term) ||
      row.title.length > 160
    )
      continue;
    const result = await db.query(
      `INSERT INTO commercial_cases(company, evidence, discovered_lei, sources,priority)
      SELECT $1,$2,$3,$4,-1 WHERE NOT EXISTS (SELECT 1 FROM commercial_cases WHERE lower(company)=lower($1))
        AND NOT EXISTS (SELECT 1 FROM commercial_cases WHERE step<5 AND attempts<3 AND due<=now())
        AND NOT (SELECT paused FROM system_settings WHERE id=1)
      ON CONFLICT DO NOTHING RETURNING id`,
      [
        row.title,
        'Ricerca automatica GLEIF per «' +
          term +
          '». Solo identità societaria, nessuna gara o esigenza documentata. Verificare attività e territori serviti. ' +
          row.url,
        lei,
        JSON.stringify([row]),
      ],
    );
    if (result.rowCount) {
      outcome = 'In coda · ' + row.title;
      break;
    }
  }
  const found = outcome.startsWith('In coda');
  const misses = found ? 0 : state.misses + 1;
  const pause = misses >= terms.length ? 300 : 0;
  await db.query(
    `UPDATE commercial_discovery SET cursor_no=cursor_no+$2,next_run=now()+$3*interval '1 second',outcome=$1,
 reserve=$4,pages=$5,misses=$6 WHERE id=1`,
    [outcome, rows.length ? 0 : 1, pause, JSON.stringify(rows), state.pages, pause ? 0 : misses],
  );
  if (found || pause)
    await db.query("INSERT INTO sales_events(actor,action,detail) VALUES ('Ricerca','GLEIF',$1)", [
      found ? outcome : 'Giro senza nuovi risultati, riprovo tra 5 minuti',
    ]);
  return true;
}
