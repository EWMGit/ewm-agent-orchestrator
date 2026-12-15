import test from 'node:test';
import assert from 'node:assert/strict';
Object.assign(process.env, {
  SEED_DEFAULT_MISSION: 'false',
  COMMERCIAL_VOICE: 'true',
  COMMERCIAL_EMBED_MODEL: 'ewm-e5-local',
  DEFAULT_MODEL: 'test',
  OLLAMA_BASE_URL: 'http://ollama:11434',
});
const { reconcile } = await import('../llm/power.js');
const { decodeSignal, holdForLM } = await import('../llm/priority.js');
test('priorità LM Studio, stato obsoleto o non valido non autorizza il riavvio', () => {
  assert.equal(decodeSignal('{"loaded":false,"at":100}', 100000), 'free');
  assert.equal(decodeSignal('{"loaded":true,"at":100}', 100000), 'loaded');
  assert.equal(decodeSignal('{"loaded":false,"at":100}', 132000), 'unknown');
  assert.equal(decodeSignal('{"loaded":"false","at":100}', 100000), 'unknown');
});
test('rilascio verificato, ricarica e guasto di un worker', async () => {
  let loaded = true,
    refuse = false;
  const calls: string[] = [];
  const send: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/ps')) return Response.json({ models: loaded ? [{ name: 'test:latest' }] : [] });
    if (url.endsWith('/generate')) {
      const data = JSON.parse(String(init?.body));
      assert.ok(['test', 'test:latest'].includes(data.model));
      if (!refuse) loaded = data.keep_alive !== 0;
      return Response.json({ done: true });
    }
    return new Response(url.endsWith('/sleep') ? 'idle' : 'ready');
  };
  const signal = AbortSignal.timeout(10000);
  refuse = true;
  assert.equal(await reconcile(true, false, signal, send), false);
  refuse = false;
  assert.equal(await reconcile(true, false, signal, send), true);
  assert.equal(loaded, false);
  assert.equal(await reconcile(false, true, signal, send), true);
  assert.equal(loaded, true);
  for (const name of ['voice', 'semantics'])
    for (const action of ['sleep', 'wake']) assert.ok(calls.includes('http://' + name + ':8081/' + action));
  await assert.rejects(reconcile(true, false, signal, async () => new Response('', { status: 503 })));
});

test('LM Studio prevale sul timer e attende il rilascio stabile', () => {
  assert.equal(holdForLM(true, 'loaded', false, 0), true);
  assert.equal(holdForLM(true, 'unknown', false, 0), true);
  assert.equal(holdForLM(true, 'free', true, 11999), true);
  assert.equal(holdForLM(true, 'free', true, 12000), false);
  assert.equal(holdForLM(false, 'loaded', true, 0), false);
});
