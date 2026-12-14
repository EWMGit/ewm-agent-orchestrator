import type { PoolClient } from 'pg';
import { searchGleif } from './commercialSources.js';

const terms = [
  'igiene urbana',
  'servizi ambientali',
  'raccolta rifiuti',
  'igiene ambientale',
  'gestione rifiuti',
  'servizi ecologici',
];

export async function discover(db: PoolClient, search: typeof searchGleif, report: (role: string) => void) {
  const state = (
    await db.query(
      'SELECT cursor_no FROM commercial_discovery WHERE id=1 AND enabled AND next_run<=now() FOR UPDATE SKIP LOCKED',
    )
  ).rows[0];
  if (!state) return false;
  const term = terms[state.cursor_no % terms.length];
  const page = 1 + (Math.floor(state.cursor_no / terms.length) % 5);
  report('Ricerca autonoma · ' + term);
  let rows: Awaited<ReturnType<typeof searchGleif>>;
  try {
    rows = await search(term, page);
  } catch {
    await db.query(
      "UPDATE commercial_discovery SET outcome='GLEIF non disponibile',next_run=now()+interval '1 hour' WHERE id=1",
    );
    return true;
  }
  const area = (await db.query('SELECT territory FROM sales_office')).rows[0].territory.toLowerCase();
  let outcome = 'Nessuna nuova azienda per «' + term + '»';
  for (const row of rows) {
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
      `INSERT INTO commercial_cases(company, evidence, discovered_lei, sources)
      SELECT $1,$2,$3,$4 WHERE NOT EXISTS (SELECT 1 FROM commercial_cases WHERE lower(company)=lower($1))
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
  await db.query(
    "UPDATE commercial_discovery SET cursor_no=cursor_no+$2,next_run=now()+interval '6 hours',outcome=$1 WHERE id=1",
    [outcome, outcome.startsWith('In coda') ? 0 : 1],
  );
  return true;
}
