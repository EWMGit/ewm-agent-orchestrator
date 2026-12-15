import {directBrief} from '../orchestrator/directBrief.js';
import assert from 'node:assert/strict';
import type { Pool } from 'pg';
import { readFile } from 'node:fs/promises';
import { cards, upkeepOverview, upkeepStep, syncUpkeep } from '../orchestrator/upkeep.js';
import { recall } from '../orchestrator/localMemory.js';

export async function upkeepFixture(pool: Pool) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const migration = await readFile(
      new URL('../db/migrations/022_company_work.sql', import.meta.url),
      'utf8',
    );
    await db.query("UPDATE commercial_cases SET decision='archive'");
    await db.query('UPDATE commercial_discovery SET enabled=true,upkeep_due=now()');
    await db.query(`INSERT INTO sales_awards(code,published,buyer,title,winners,contacts,cigs)
    VALUES('999-2026',current_date,'Comune','Raccolta e software','{"Alfa Uno","Beta Due"}','{}','{}')`);
    await db.query(`INSERT INTO commercial_cases(company,award,step,decision,notes)
    SELECT n,'999-2026',5,'review',jsonb_build_array('A','B','C',E'CRM\\nControllare\\nterritori') FROM unnest(ARRAY['Alfa Uno','Beta Due','Gamma']) n`);
    await db.query(
      `INSERT INTO sales_events(case_id,actor,action,detail) SELECT id,'Direzione','Riesame','' FROM commercial_cases WHERE award='999-2026'`,
    );
    await db.query(`INSERT INTO sales_actions(case_id,channel,recipient,body)
    SELECT id,'task',company,'Controllare territori' FROM commercial_cases WHERE award='999-2026'`);
    await db.query(`INSERT INTO sales_actions(case_id,channel,recipient,body)
    SELECT id,'task',company,'Incarico manuale' FROM commercial_cases WHERE award='999-2026'`);
    await db.query(
      migration.slice(migration.indexOf('UPDATE sales_actions'), migration.indexOf('-- The company')),
    );
    await syncUpkeep(db);
    const initial = await upkeepOverview(db);
    assert.equal(initial.reclassified, 3);
    assert.equal(initial.companies, 3);
    assert.equal(initial.queued, 9);
    assert.equal(
      (await db.query("SELECT * FROM sales_actions WHERE internal AND status<>'pending'")).rowCount,
      0,
    );
    let downloads = 0;
    const lei = 'ABCDEFGHIJ0123456789';
    const tools = {
      contacts: async (name: string) => (name === 'Gamma' ? [] : [{ title: name, id: 'contact' }]),
      history: async () => ({
        title: 'Alfa Uno',
        relationship: { pending: 1 },
        timeline: [{ day: '2022-01-01', kind: 'activity', title: 'NON COPIARE' }],
      }),
      search: async (name: string) =>
        name === 'Alfa Uno'
          ? [
              {
                title: name,
                url: 'https://search.gleif.org/#/record/' + lei,
                description: 'Catania · IT · ACTIVE · LEI ' + lei,
              },
            ]
          : [],
      pdf: async () => {
        downloads++;
        return 'p. 4 · Software RFID per il lotto 1';
      },
    };
    const tick = async () => {
      await db.query('UPDATE commercial_discovery SET upkeep_due=now()');
      return upkeepStep(db, () => {}, tools);
    };
    await db.query('UPDATE system_settings SET paused=true');
    assert.equal(await tick(), false);
    await db.query('UPDATE system_settings SET paused=false');
    for (let i = 0; i < 9; i++) assert.equal(await tick(), true);
    assert.equal(await tick(), false);
    const result = await upkeepOverview(db);
    assert.equal(downloads, 1);
    assert.equal(result.confirmed, 3);
    assert.match(await directBrief(db,'Scheda Alfa Uno')??'',/Catania/);
    assert.match(await directBrief(db,'Scheda Alfa')??'',/Software RFID/);
    assert.match(await directBrief(db,'Scheda xyz')??'',/Nessuna scheda/);
    assert.match(await directBrief(db,'Rientro')??'',/3 riscontri documentati nuovi o aggiornati su 2/);
    assert.match(await directBrief(db,'Riepilogo')??'',/Ultime 24 ore/);
    assert.equal(await directBrief(db,'Come va?'),null);
    assert.equal(result.reused, 1);
    assert.equal(result.hints, 1);
    assert.equal(result.queued, 0);
    assert.equal((await recall(db, 'Alfa Uno', 1)).length, 2);
    assert.equal((await recall(db, 'Gamma', 1)).length, 0);
    const list = await cards(db, 'Alfa', 0);
    assert.equal(list.rows.length, 1);
    assert.deepEqual(list.rows[0].previous, ['Controllare territori']);
    assert.ok(!JSON.stringify(list).includes('NON COPIARE'));
    await db.query("UPDATE sales_upkeep SET due=now() WHERE state IN ('gap','unavailable')");
    for (let i = 0; i < 5; i++) assert.equal(await tick(), true);
    assert.equal((await upkeepOverview(db)).parked, 5);
    assert.equal((await db.query('SELECT * FROM sales_upkeep_changes')).rowCount, 9);
    await db.query("UPDATE sales_awards SET title='Rettifica' WHERE code='999-2026'");
    await syncUpkeep(db);
    assert.equal((await upkeepOverview(db)).queued, 3);
    await db.query("UPDATE commercial_cases SET decision='archive' WHERE company='Alfa Uno'");
    await syncUpkeep(db);
    assert.equal((await cards(db, 'Alfa Uno', 0)).rows.length, 0);
  } finally {
    await db.query('ROLLBACK');
    db.release();
  }
}
