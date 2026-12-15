import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageExcerpts,promptEvidence,attachExcerpt} from '../orchestrator/excerpts.js';
test('date, negazioni e rettifiche mantengono le pagine del PDF',()=>{
  const text=pageExcerpts('Trasporto rifiuti\nTrasporto rifiuti\nTermine per il ricevimento:\n15/12/2026 12:00\fRettifica del termine\nNon\nrichiesto software RFID');
  assert.match(text,/p. 1 · Termine per il ricevimento: 15\/12\/2026 12:00/);
  assert.match(text,/p. 2 · Rettifica/);
  assert.match(text,/Non richiesto software RFID/);
  assert.equal(text.match(/Trasporto rifiuti/g)?.length,1);
});
test('aggiornare il PDF conserva la descrizione iniziale ed evita duplicati',()=>{
  const base='x'.repeat(1450);
  const evidence=attachExcerpt(attachExcerpt(base,'vecchio'),'y'.repeat(1600));
  assert.ok(evidence.startsWith(base));
  assert.ok(!evidence.includes('vecchio'));
  assert.ok(promptEvidence(evidence).length<=2200);
  assert.ok(promptEvidence(evidence).endsWith('y'.repeat(1600)));
});
test('il secondo estratto seleziona solo altri passaggi rilevanti e ignora le intestazioni',()=>{
  const text='Titolo documento\nPrima scadenza\nPesatura elettronica';
  assert.equal(pageExcerpts(text,'p. 1 · Prima scadenza'),'p. 1 · Pesatura elettronica');
  assert.throws(()=>pageExcerpts(text,pageExcerpts(text)));
});

test('il titolo ripetuto con termini diversi conserva entrambe le date',()=>{
  const text=pageExcerpts('Termine per il ricevimento:\n18/12/2026\fTermine per il ricevimento:\n24/12/2026');
  assert.match(text,/p. 1 · Termine per il ricevimento: 18/);
  assert.match(text,/p. 2 · Termine per il ricevimento: 24/);
});
