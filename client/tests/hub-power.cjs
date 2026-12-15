// Run from client with Playwright available. All data and requests are mocked.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const code = require('esbuild').buildSync({
    stdin: {
      contents: `
import {createRoot} from 'react-dom/client';
import {CommercialQueue} from './src/pages/CommercialQueue';
import {setActiveNodeId} from './src/api/client';
setActiveNodeId('aaaa1111-1111-4111-8111-111111111111');
createRoot(document.body).render(<CommercialQueue showQueue={false}/>);`,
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
    const data = { cases: [], paused: false, power: 'idle', lm_priority: true, held: true, lm: 'loaded' };
    const actions = [];
    await p.route('**/*', async (r) => {
      const path = new URL(r.request().url()).pathname;
      const prefix = '/api/node-proxy/aaaa1111-1111-4111-8111-111111111111/api/';
      assert.ok(path.startsWith(prefix), path);
      const endpoint = path.slice(prefix.length);
      if (r.request().method() === 'POST') {
        actions.push(endpoint);
        if (endpoint === 'control/timed-pause') {
          assert.equal(r.request().postDataJSON().minutes, 60);
          data.paused = true;
          data.resume_at = '2026-12-15T13:00:00Z';
        }
        if (endpoint === 'control/pause') {
          data.paused = true;
          data.resume_at = null;
        }
        if (endpoint === 'control/resume') {
          data.paused = false;
          data.resume_at = null;
        }
        if (endpoint === 'commercial/cases/priority') {
          assert.equal(r.request().postDataJSON().enabled, false);
          data.lm_priority = false;
          data.held = false;
          data.power = 'active';
        }
      } else assert.equal(endpoint, 'commercial/cases');
      await r.fulfill({ json: data });
    });
    await p.route('https://test.invalid/', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<body></body>' }),
    );
    await p.goto('https://test.invalid/');
    await p.addScriptTag({ content: code });
    const click = (name) => p.getByRole('button', { name, exact: true }).click();

    await click('1 ora');
    await p.getByText(/Ripresa programmata/).waitFor();
    await click('Resta in pausa senza timer');
    await click('Togli pausa manuale');
    await p.getByText('Modelli scaricati dalla RAM').waitFor();
    await p.getByRole('switch').click();
    await p.getByText('Attivo', { exact: true }).waitFor();
    assert.deepEqual(actions, [
      'control/timed-pause',
      'control/pause',
      'control/resume',
      'commercial/cases/priority',
    ]);
    console.log('PASS timer, manual, LM switch');
  } finally {
    await b.close();
  }
})();
