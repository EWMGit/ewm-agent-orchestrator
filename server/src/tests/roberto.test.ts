import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import express from 'express';
import pg from 'pg';
import { settings, whatsappStatus, incoming, scheduled } from '../orchestrator/roberto.js';
import { robertoRouter } from '../routes/roberto.js';

const cfg = settings.parse({
  recipients: ['15550101001', '15550101002', '15550101003', '15550101004'],
  senderId: '123456789',
  appSecret: 'A'.repeat(32),
  accessToken: 'B'.repeat(36),
  verifyToken: 'C'.repeat(32),
  accountZone: 'Europe/Rome',
  dedicatedUnbilledSender: true,
  enableFreeOnly: true,
});
test('Roberto rifiuta il quinto destinatario e configurazioni a pagamento', () => {
  assert.throws(() => settings.parse({ ...cfg, recipients: [...cfg.recipients, '15550101005'] }));
  assert.throws(() => settings.parse({ ...cfg, dedicatedUnbilledSender: false }));
  assert.throws(() => settings.parse({ ...cfg, enableFreeOnly: false }));
});
test(
  'WhatsApp interno, webhook firmato e budget condiviso',
  { skip: !process.env.COMMERCIAL_TEST_DATABASE },
  async () => {
    const root = new pg.Pool({ connectionString: process.env.COMMERCIAL_TEST_DATABASE });
    const schema = 'wa_test_' + process.pid;
    await root.query('CREATE SCHEMA ' + schema);
    const db = new pg.Pool({
      connectionString: process.env.COMMERCIAL_TEST_DATABASE,
      options: '-c search_path=' + schema,
    });
    const sent: any[] = [];
    const send: typeof fetch = async (url, init) => {
      sent.push({ url, ...JSON.parse(String(init?.body)) });
      return Response.json({ messages: [{ id: 'wa' + sent.length }] });
    };
    const server = express()
      .use(robertoRouter(db, () => cfg, send))
      .listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw Error();
      const url = 'http://127.0.0.1:' + address.port + '/';
      await db.query(
        await readFile(new URL('../db/migrations/021_roberto_whatsapp.sql', import.meta.url), 'utf8'),
      );
      await db.query(await readFile(new URL('../db/migrations/023_roberto_whatsapp_topic.sql', import.meta.url), 'utf8'));
      await db.query(await readFile(new URL('../db/migrations/024_roberto_conversation.sql', import.meta.url), 'utf8'));
      const at = new Date('2026-12-15T07:30:00Z');
      const msg = (from: string, id: string, body = 'ATTIVA', when = at) => ({
        from,
        id,
        type: 'text',
        text: { body },
        timestamp: String(Math.floor(+when / 1000)),
      });
      const [a, b, c, d] = cfg.recipients;
      await incoming(db, cfg, msg('15550101005', 'foreign'), at, send);
      await incoming(db, cfg, msg(a, 'no', 'STATO'), at, send);
      assert.equal(sent.length, 0);
      await Promise.all([a, b, c, d, a].map((n) => incoming(db, cfg, msg(n, n), at, send)));
      assert.equal(sent.length, 4);
      assert.ok(
        sent.every((m) => m.type === 'text' && !m.template && m.url.endsWith('/123456789/messages')),
      );
      assert.equal((await whatsappStatus(db, cfg, at)).available, 4);
      const later = new Date(+at + 10000);
      await incoming(db, cfg, msg(b, 'stop', 'STOP', later), later, send);
      await incoming(db, cfg, msg(b, 'delayed'), later, send);
      assert.equal((await whatsappStatus(db, cfg, later)).available, 3);
      await scheduled(db, cfg, new Date(+at + 86400000), send).catch(() => {
        throw Error('nessun riepilogo a finestra chiusa');
      });
      assert.equal(sent.length, 4);
      await db.query(`INSERT INTO roberto_wa_out(event_key,peer,period)
      SELECT i::text,(SELECT peer FROM roberto_wa_chat LIMIT 1),'2026-12-01' FROM generate_series(1,945) i`);
      await Promise.all(
        [a, c, d].map((n) => incoming(db, cfg, msg(n, n + 'race', 'stato', later), later, send)),
      );
      assert.equal(sent.length, 5);
      assert.equal((await whatsappStatus(db, cfg, later)).used, 950);
      const next = new Date('2026-12-31T23:01:00Z');
      assert.equal((await whatsappStatus(db, cfg, next)).used, 0);
      await incoming(db, cfg, msg(a, 'jan', 'stato', next), next, send);
      assert.equal(sent.length, 6);
      const challenge = await fetch(
        url + '?hub.mode=subscribe&hub.challenge=123&hub.verify_token=' + cfg.verifyToken,
      );
      assert.equal(await challenge.text(), '123');
      const hook = async (value: object, valid = true) => {
        const body = JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              changes: [
                { field: 'messages', value: { metadata: { phone_number_id: cfg.senderId }, ...value } },
              ],
            },
          ],
        });
        return fetch(url, {
          method: 'POST',
          body,
          headers: {
            'Content-Type': 'application/json',
            'X-Hub-Signature-256':
              'sha256=' +
              createHmac('sha256', valid ? cfg.appSecret : 'wrong')
                .update(body)
                .digest('hex'),
          },
        });
      };
      assert.equal((await hook({}, false)).status, 403);
      assert.equal(
        (await hook({ statuses: [{ id: 'wa6', status: 'read', pricing: { type: 'regular' } }] })).status,
        200,
      );
      const status = await whatsappStatus(db, cfg, next);
      assert.ok(status.halted);
      assert.equal(status.delivered, 1);
      await incoming(db, cfg, msg(d, 'jan2', 'stato', next), next, send);
      assert.equal(sent.length, 6);
    } finally {
      server.close();
      await db.end();
      await root.query('DROP SCHEMA ' + schema + ' CASCADE');
      await root.end();
    }
  },
);

import { intent } from '../orchestrator/robertoIntent.js';
test('Domande naturali, sola lettura e fallback del modello',async()=>{
  for (const [q, expected] of [
    ['Roberto come siamo messi con le SRR siciliane?', 'srr'],
    ['Hai bozze CRM?', 'pending'], ['Abbiamo gare domani?', 'due'],
    ['Quali pratiche sono ferme?', 'blocked'], ['Mi fai un riepilogo?', 'summary'],
    ['Quanti messaggi restano?', 'status'], ['Approva le bozze CRM', 'help'],
  ]) assert.equal(await intent(q,async()=>{throw Error()}),expected);
  assert.equal(await intent('Come va?',async()=> 'summary'),'summary');
  assert.equal(await intent('Come va?',async()=> 'send'),'help');
  assert.equal(await intent('Come va?',async()=>{throw Error()}),'help');
});

test('Le domande sulla governance SRR risolvono località e ambiguità', async () => {
  const { srrGovernanceAnswer } = await import('../orchestrator/robertoSrr.js');
  assert.match(srrGovernanceAnswer('Mi ricordi chi c’è ad Enna?', false) ?? '', /Antonio Licciardo/);
  assert.match(srrGovernanceAnswer('E a Enna?', true) ?? '', /Salvatore Messina/);
  assert.match(srrGovernanceAnswer('E a Catania?', true) ?? '', /Quale SRR/);
  assert.match(srrGovernanceAnswer('E Catania nord?', true) ?? '', /Concetto Stagnitti/);
  assert.equal(srrGovernanceAnswer('Ci sono gare a Enna?', true), undefined);
  assert.equal(srrGovernanceAnswer('Contatta il presidente a Enna', true), undefined);
});
