// Run from client with Playwright available. All data and requests are mocked.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const code = require('esbuild').buildSync({
    stdin: {
      contents: `
import {createRoot} from 'react-dom/client';
import {Office} from './src/pages/Office';
import {api} from './src/api/client';
api.office=async p=>!p?{settings:{next_scan:new Date().toISOString()},actions:Array.from({length:7},(_,i)=>({id:String(i),recipient:'Ente '+i,status:'pending',channel:'gara',body:'Decisione '+i})),checks:[],report:{},notices:[],crm:false,whatsapp:{configured:false,available:0,recipients:0,limit:950,used:0,delivered:0},upkeep:{companies:12,changes:3,queued:1,reused:4,confirmed:11,gaps:1,parked:1,reclassified:6,hints:0}}:p.action==='companyCards'?{rows:p.q==='assenza'?[]:[{label:'alfa',company:'Alfa Uno',items:[{kind:'document',ref:'999-2026',summary:'Operatore presente',state:'confirmed',source:'https://ted.europa.eu/it/notice/999-2026/html',citation:'p. 2 · Esempio',due:'2026-12-23'}],previous:['Verifica storica']}],more:false}:null;
createRoot(document.body).render(<Office/>);`,
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    jsx: 'automatic',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  }).outputFiles[0].text;
  const b = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(2500);
    p.on('pageerror', (e) => console.log(e.message));
    p.on('dialog', (d) => d.accept());
    let requests = 0;
    await p.route('**/*', (r) => {
      requests++;
      return r.abort();
    });
    await p.route('https://test.invalid/', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<body></body>' }),
    );
    await p.goto('https://test.invalid/');
    await p.addScriptTag({ content: code });
    const click = (name) => p.getByRole('button', { name, exact: true }).click();

    await p.getByText('Da collegare a Meta').waitFor();
    assert.match(await p.getByLabel('Roberto WhatsApp').innerText(), /0 di 950/);
    await click('Cerca nelle schede');
    await p.getByText(/Alfa Uno/).click();
    await p.getByText('p. 2 · Esempio').waitFor();
    assert.match(await p.getByRole('link', { name: /Apri fonte/ }).getAttribute('href'), /ted.europa.eu/);
    await p.getByLabel('Nome azienda').fill('assenza');
    await click('Cerca');
    await p.getByText('Nessuna scheda trovata.').waitFor();
    await click('Tutte');
    await p.getByText('Alfa Uno').waitFor();
    await click('Vedi le decisioni');
    assert.equal(await p.getByText(/^Decisione /).count(), 5);
    await click('Mostra anche le altre e lo storico');
    assert.equal(await p.getByText(/^Decisione /).count(), 7);
    assert.equal(requests, 0);
    console.log(
      'PASS schede, fonte, filtro, limite decisioni, WhatsApp disattivato, zero richieste esterne',
    );
  } finally {
    await b.close();
  }
})();
