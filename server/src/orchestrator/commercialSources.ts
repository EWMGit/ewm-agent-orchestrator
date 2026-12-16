import {romeDate} from './romeDate.js';
import fs from 'node:fs';
import pg from 'pg';
import { z } from 'zod';
import { getConfig } from '../config.js';
let crm: pg.Pool | undefined;
const directory = '/run/ewm-crm';
export function crmConfigured() {
  return (
    Boolean(getConfig().ECO_CRM_READ_DATABASE_URL) ||
    ['pool.json', 'read-password', 'root.crt'].every((name) => fs.existsSync(directory + '/' + name))
  );
}

function crmPool() {
  if (crm) return crm;
  const connectionString = getConfig().ECO_CRM_READ_DATABASE_URL;
  const config: pg.PoolConfig = connectionString
    ? { connectionString }
    : {
        ...z
          .object({
            host: z.string().regex(/^aws-\d+-eu-central-1\.pooler\.supabase\.com$/),
            user: z.string().regex(/^ewm_commercial_pilot\.[a-z0-9]+$/),
            database: z.literal('postgres'),
          })
          .strict()
          .parse(JSON.parse(fs.readFileSync(directory + '/pool.json', 'utf8'))),
        password: fs.readFileSync(directory + '/read-password', 'utf8').trim(),
        ssl: { ca: fs.readFileSync(directory + '/root.crt', 'utf8'), rejectUnauthorized: true },
      };
  crm = new pg.Pool({
    ...config,
    application_name: 'ewm-commercial-read',
    max: 2,
    idleTimeoutMillis: 60000,
    connectionTimeoutMillis: 8000,
    statement_timeout: 5000,
  });
  crm.on('error', handleCrmPoolError);
  return crm;
}

export async function checkCrmRead() {
  if (!crmConfigured()) return false;
  const result = await crmPool().query(`SELECT current_setting('transaction_read_only') AS mode,
    has_table_privilege(current_user,'ewm_commercial.contacts','INSERT,UPDATE,DELETE') AS writes,
    EXISTS(SELECT 1 FROM ewm_commercial.contacts) AS readable`);
  if (result.rows[0].mode !== 'on' || result.rows[0].writes)
    throw new Error('Eco CRM: privilegi non conformi');
  return true;
}

export async function readContacts(term: string) {
  if (!crmConfigured()) return null;
  await checkCrmRead();
  const pattern = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';

  const { rows } = await crmPool().query(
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

export async function relationship(contact: string) {
  const result = await crmPool().query(
    'SELECT last_activity::date::text AS last_activity,pending,next_due::text AS next_due FROM ewm_commercial.relationships WHERE id=$1',
    [contact],
  );
  return result.rows[0];
}

export async function openFollowups(through?: string) {
  if (!(await checkCrmRead())) return [];
  const result = await crmPool()
    .query(`SELECT c.id,c.title,c.company,r.next_due::text AS next_due,r.pending,r.last_activity::date::text AS last_activity
 FROM ewm_commercial.relationships r JOIN ewm_commercial.contacts c USING(id)
 WHERE r.pending>0 AND ($1::date IS NULL OR r.next_due <= $1::date)
 ORDER BY r.next_due NULLS LAST,c.title,c.id LIMIT 30`, [through ?? null]);
  return result.rows;
}

export async function crmCard(id: string) {
  if (!(await checkCrmRead())) throw Error('CRM non configurato');
  const result = await crmPool().query(
    'SELECT id,kind,title,email,company,status FROM ewm_commercial.contacts WHERE id=$1',
    [id],
  );
  if (!result.rows.length) return null;
  return { ...result.rows[0], relationship: await relationship(id) };
}

// The read view contains one row per contact, not one row per individual task.
export async function dueContacts(today:string) {
  if(!(await checkCrmRead()))throw Error('Eco CRM non configurato');
  const result=await crmPool().query(
    `SELECT count(*)::int AS contacts,
        count(*) FILTER(WHERE next_due::date < $1::date)::int AS overdue,
        count(*) FILTER(WHERE next_due::date = $1::date)::int AS today,
        count(*) FILTER(WHERE next_due IS NULL)::int AS undated
     FROM ewm_commercial.relationships WHERE pending>0`,[today]);
  return result.rows[0];
}

// A missing CRM grant must not hide the rest of the contact card.
export const timelineSql = `
  (SELECT kind,due::text AS day,start_time,channel,title,status
   FROM ewm_commercial.timeline WHERE contact_id=$1 AND kind='activity' AND due<=$2::date
   ORDER BY due DESC,start_time DESC NULLS LAST,title LIMIT 10)
  UNION ALL
  (SELECT kind,due::text AS day,start_time,channel,title,status
   FROM ewm_commercial.timeline WHERE contact_id=$1 AND kind='event' AND due>=$2::date
   ORDER BY due,start_time NULLS LAST,title LIMIT 5)
  UNION ALL
  (SELECT kind,due::text AS day,start_time,channel,title,status
   FROM ewm_commercial.timeline WHERE contact_id=$1 AND kind='event' AND due<$2::date
   ORDER BY due DESC,start_time DESC NULLS LAST,title LIMIT 3)`;

export async function contactHistory(id:string) {
  const card=await crmCard(id);
  if(!card)return null;
  try {
    const db=crmPool();
    const allowed=await db.query(`SELECT current_setting('transaction_read_only')='on'
      AND NOT has_table_privilege(current_user,to_regclass('ewm_commercial.timeline'),'INSERT,UPDATE,DELETE') AS safe`);
    if(!allowed.rows[0]?.safe)return {...card,timeline:null};
    const timeline=(await db.query(timelineSql,[id,romeDate()])).rows;
    return {...card,timeline};
  } catch {return {...card,timeline:null};}
}

// Search the approved CRM view without loading contact details into the lookup.
export async function searchContactNames(terms: string[]) {
  const { rows } = await crmPool().query<{id:string; title:string; company:string; status:string; score:number}>(
    `SELECT id,title,company,status,score FROM (
       SELECT id,title,company,status,
         (SELECT count(*)::int FROM unnest($1::text[]) term
          WHERE strpos(lower(concat_ws(' ',title,company)),term)>0) AS score
       FROM ewm_commercial.contacts
     ) matches WHERE score>0 ORDER BY score DESC,title,id LIMIT 6`,
    [terms],
  );
  return rows;
}

export async function readTaskBoard(day: string) {
  if (!(await checkCrmRead())) return null;
  const db = crmPool();
  const access = await db.query(
    `SELECT has_table_privilege(current_user,to_regclass('ewm_commercial.open_tasks'),'SELECT')
      AND NOT has_table_privilege(current_user,to_regclass('ewm_commercial.open_tasks'),'INSERT,UPDATE,DELETE') AS allowed`,
  );
  if (!access.rows[0]?.allowed) return null;
  const { rows } = await db.query<{ title: string; due: string; section: 'today' | 'overdue'; total: number }>(
    `WITH grouped AS (
      SELECT id,title,due,CASE WHEN due=$1::date THEN 'today' ELSE 'overdue' END AS section
      FROM ewm_commercial.open_tasks WHERE due <= $1::date
    ), ranked AS (
      SELECT *, count(*) OVER (PARTITION BY section)::int AS total,
        row_number() OVER (PARTITION BY section ORDER BY due,title,id) AS position
      FROM grouped
    )
    SELECT title,due::text,section,total FROM ranked WHERE position<=15 ORDER BY section,position`,
    [day],
  );
  return rows;
}
