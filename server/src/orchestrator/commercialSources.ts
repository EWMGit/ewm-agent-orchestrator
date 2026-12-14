import pg from 'pg';
import { z } from 'zod';
import { getConfig } from '../config.js';
let crm: pg.Pool | undefined;
export async function readContacts(term: string) {
  const connectionString = getConfig().ECO_CRM_READ_DATABASE_URL;
  if (!connectionString) return null;
  if (!crm) {
    crm = new pg.Pool({ connectionString, max: 2, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    crm.on('error', handleCrmPoolError);
  }
  const pattern = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';

  const { rows } = await crm.query(
    `SELECT id, kind, title, email, company, status FROM ewm_commercial.contacts
       WHERE title ILIKE $1 OR email ILIKE $1 OR company ILIKE $1
       ORDER BY title, id LIMIT 20`,
    [pattern],
  );
  return rows;
}

function handleCrmPoolError() {
  console.warn('[commercial] Connessione inattiva Eco CRM interrotta.');
}

const leiRecords = z.object({
  data: z.array(
    z.object({
      id: z.string().regex(/^[A-Z0-9]{20}$/),
      attributes: z.object({
        entity: z.object({
          legalName: z.object({ name: z.string() }),
          legalAddress: z.object({ city: z.string().nullish(), country: z.string() }),
          status: z.string().nullish(),
        }),
      }),
    }),
  ),
});

export async function searchGleif(query: string, page = 1) {
  const url = new URL('https://api.gleif.org/api/v1/lei-records');
  url.search = new URLSearchParams({
    'filter[entity.legalName]': query,
    'filter[entity.legalAddress.country]': 'IT',
    'page[size]': '8',
    'page[number]': String(page),
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw new Error('GLEIF request failed');
  const records = leiRecords.parse(await response.json()).data;
  return records.map(({ id, attributes: { entity } }) => ({
    title: entity.legalName.name,
    url: 'https://search.gleif.org/#/record/' + id,
    description: [entity.legalAddress.city, entity.legalAddress.country, entity.status, 'LEI ' + id]
      .filter(Boolean)
      .join(' · '),
  }));
}
