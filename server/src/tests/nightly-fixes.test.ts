/**
 * Regressioni dai fallimenti delle run notturne del 11-12/12/2026 (221 run, 66 fallite).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Il client Ollama singleton legge OLLAMA_BASE_URL al primo import: va impostato prima degli import dinamici
const fakeOllama = await startFakeOllama();
process.env.OLLAMA_BASE_URL = fakeOllama.url;

const { classifyFindingSeverity, toIsoDay } = await import('../orchestrator/plannerLogic.js');
const { OllamaClient, OllamaTransientError, isTransientOllamaError } = await import('../llm/ollamaClient.js');
const { registerCodebaseTools } = await import('../tools/codebaseTools.js');
registerCodebaseTools();
const { buildVerifierOutputJsonSchema, estimatePromptTokens, runVerifierAgent } = await import(
  '../orchestrator/runner.js'
);

type Handler = (body: Record<string, unknown>, req: http.IncomingMessage, res: http.ServerResponse) => void;

async function startFakeOllama() {
  const handlers: Handler[] = [];
  const requests: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/api/tags')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [] }));
      return;
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      requests.push(body);
      const handler = handlers.shift();
      if (!handler) {
        res.writeHead(500);
        res.end('no handler');
        return;
      }
      handler(body, req, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    handlers,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function reply(message: Record<string, unknown>, evalCount = 20, promptCount = 100): Handler {
  return (_body, _req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { role: 'assistant', content: '', ...message }, done: false })}\n`);
    res.end(
      `${JSON.stringify({
        message: { role: 'assistant', content: '' },
        done: true,
        done_reason: 'stop',
        prompt_eval_count: promptCount,
        eval_count: evalCount,
        prompt_eval_duration: 1_000_000,
        eval_duration: 1_000_000,
      })}\n`
    );
  };
}

test.after(async () => {
  await fakeOllama.close();
});

test('toIsoDay accetta i Date restituiti da node-postgres (bug delle 58 pianificazioni fallite)', () => {
  // node-postgres restituisce TIMESTAMPTZ come Date: .slice() sul valore grezzo lanciava TypeError
  assert.equal(toIsoDay(new Date('2026-12-11T19:18:04.000Z')), '2026-12-11');
  assert.equal(toIsoDay('2026-12-11T23:30:00+01:00'), '2026-12-11');
  assert.equal(toIsoDay(null), null);
  assert.equal(toIsoDay(undefined), null);
  assert.equal(toIsoDay('non-una-data'), null);
});

test('classifyFindingSeverity applica le soglie di salvataggio e verifica', () => {
  const t = { verify_min_severity: 'medium' as const, store_min_severity: 'low' as const };
  assert.equal(classifyFindingSeverity('info', t), 'drop');
  assert.equal(classifyFindingSeverity('low', t), 'skipped');
  assert.equal(classifyFindingSeverity('medium', t), 'pending');
  assert.equal(classifyFindingSeverity('critical', t), 'pending');
  // Soglie a info = comportamento precedente: tutto salvato e verificato
  assert.equal(classifyFindingSeverity('info', { verify_min_severity: 'info', store_min_severity: 'info' }), 'pending');
});

test('isTransientOllamaError riconosce i crash della notte ma non pausa e timeout', () => {
  assert.ok(isTransientOllamaError(new Error('socket hang up')));
  assert.ok(isTransientOllamaError(new Error('Ollama error: an error was encountered while running the model: unexpected EOF')));
  assert.ok(
    isTransientOllamaError(
      new Error('Ollama HTTP 500: {"error":"model runner has unexpectedly stopped, this may be due to resource limitations"}')
    )
  );
  assert.ok(isTransientOllamaError(new OllamaTransientError('Ollama stream interrotto')));
  assert.ok(!isTransientOllamaError(new Error('Aborted by operator pause')));
  assert.ok(!isTransientOllamaError(new Error('Ollama request timeout after 1200000ms')));
  assert.ok(!isTransientOllamaError(new Error('Ollama HTTP 400: invalid format')));
});

test('OllamaClient ritenta una volta dopo un crash e i messaggi non sembrano una pausa', async () => {
  const client = new OllamaClient(fakeOllama.url, { healthPollMs: 10, healthMaxWaitMs: 1000 });
  fakeOllama.handlers.push((_b, req) => req.socket.destroy()); // container ucciso a meta richiesta
  fakeOllama.handlers.push(reply({ content: '{"ok":true}' }));
  const res = await client.chat({ model: 'm', messages: [], numCtx: 4096, numThread: 1, numPredict: 10 });
  assert.equal(res.message.content, '{"ok":true}');

  // Senza retry l'errore e transitorio e NON contiene "abort" (l'engine lo classificherebbe come pausa)
  fakeOllama.handlers.push((_b, req) => req.socket.destroy());
  await assert.rejects(
    client.chat({ model: 'm', messages: [], numCtx: 4096, numThread: 1, numPredict: 10, transientRetries: 0 }),
    (err: Error) => isTransientOllamaError(err) && !/abort/i.test(err.message)
  );
});

test('OllamaClient tratta uno stream chiuso senza done come errore transitorio', async () => {
  const client = new OllamaClient(fakeOllama.url, { healthPollMs: 10, healthMaxWaitMs: 1000 });
  fakeOllama.handlers.push((_b, _req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.end(`${JSON.stringify({ message: { role: 'assistant', content: '{"parz' }, done: false })}\n`);
  });
  await assert.rejects(
    client.chat({ model: 'm', messages: [], numCtx: 4096, numThread: 1, numPredict: 10, transientRetries: 0 }),
    (err: Error) => err instanceof OllamaTransientError
  );
});

test('estimatePromptTokens e lo schema del Verificatore', () => {
  assert.equal(estimatePromptTokens([{ role: 'user', content: 'x'.repeat(3200 - 16) }]), 1000);
  const schema = buildVerifierOutputJsonSchema(['a', 'b']) as {
    properties: { verdicts: { minItems: number; items: { properties: { finding_id: { enum: string[] } } } } };
  };
  assert.equal(schema.properties.verdicts.minItems, 1);
  assert.deepEqual(schema.properties.verdicts.items.properties.finding_id.enum, ['a', 'b']);
});

test('Verificatore: risposta vuota dopo un tool forza il turno JSON e i tool restano identici su ogni turno', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'ewm-verifier-'));
  await fs.writeFile(path.join(workspace, 'a.ts'), 'export const a = 1;\n');
  fakeOllama.requests.length = 0;

  // Sequenza osservata alle 05:08 e 08:56: tool call, poi risposta vuota senza tool (~50 token)
  fakeOllama.handlers.push(
    reply({ tool_calls: [{ function: { name: 'read_lines', arguments: { file_path: 'a.ts', start_line: 1, end_line: 1 } } }] })
  );
  fakeOllama.handlers.push(reply({ content: '' }, 51));
  fakeOllama.handlers.push(
    reply({
      content: JSON.stringify({
        verdicts: [{ finding_id: 'f1', verdict: 'verified', severity: 'high', confidence: 90, notes: 'ok' }],
      }),
    })
  );

  const agent = {
    id: 'v', name: 'Verificatore', slug: 'verifier', role: 'verifica', system_prompt: 'Sei il verificatore.',
    model_override: null, cycle_order: 5, is_verifier: true, is_orchestrator: false, enabled: true,
    use_thinking: false, allowed_tools: ['read_lines'], max_tool_steps: 2, max_output_tokens: 1500,
    created_at: '', updated_at: '',
  };
  const finding = {
    id: 'f1', category: 'bugs', severity: 'high', confidence: 80, title: 'Titolo', target_ref: 'a.ts:1',
    description: 'Descrizione del finding', evidence_json: {}, suggested_fix: null,
  };
  const resources = { numCtx: 16384, activeThreads: 4, activeModel: 'm' };

  const { verdicts, metrics } = await runVerifierAgent({
    agent: agent as never,
    model: 'm',
    pendingFindings: [finding as never],
    knownFalsePositives: [],
    resources: resources as never,
    toolCtx: { mission: { id: 'm1' } as never, workspaceRoot: workspace, compiledSchema: null },
  });

  assert.equal(verdicts.length, 1);
  assert.equal(verdicts[0].verdict, 'verified');
  assert.equal(fakeOllama.requests.length, 3);
  const toolsJson = fakeOllama.requests.map((r) => JSON.stringify(r.tools));
  assert.ok(toolsJson[0] !== undefined && toolsJson[0] !== 'undefined');
  assert.equal(new Set(toolsJson).size, 1, 'le definizioni dei tool devono restare identiche (cache KV)');
  assert.equal(fakeOllama.requests[1].format, undefined);
  assert.equal(typeof fakeOllama.requests[2].format, 'object', 'il turno forzato usa lo schema strutturato');
  assert.ok(metrics.logs.some((l) => /forzo il turno finale JSON/.test(l.msg)));
  await fs.rm(workspace, { recursive: true, force: true });
});

test('Tool loop: oltre il 72% di num_ctx niente altri tool, si passa subito alla risposta finale', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'ewm-budget-'));
  await fs.writeFile(path.join(workspace, 'a.ts'), 'export const a = 1;\n');
  fakeOllama.requests.length = 0;
  // Primo turno: tool call con un prompt gia a 12.500 token su 16.384 (caso del run Bug fallito in timeout)
  fakeOllama.handlers.push(
    reply({ tool_calls: [{ function: { name: 'read_lines', arguments: { file_path: 'a.ts', start_line: 1, end_line: 1 } } }] }, 20, 12_500)
  );
  fakeOllama.handlers.push(
    reply({ content: JSON.stringify({ verdicts: [{ finding_id: 'f1', verdict: 'rejected', severity: 'low', confidence: 60, notes: 'no' }] }) })
  );
  const agent = {
    id: 'v', name: 'Verificatore', slug: 'verifier', role: 'verifica', system_prompt: 'Sei il verificatore.',
    model_override: null, cycle_order: 5, is_verifier: true, is_orchestrator: false, enabled: true,
    use_thinking: false, allowed_tools: ['read_lines'], max_tool_steps: 3, max_output_tokens: 1500,
    created_at: '', updated_at: '',
  };
  const { verdicts, metrics } = await runVerifierAgent({
    agent: agent as never,
    model: 'm',
    pendingFindings: [{ id: 'f1', severity: 'high', title: 'T', target_ref: 'a.ts:1', description: 'Descrizione', evidence_json: {} } as never],
    knownFalsePositives: [],
    resources: { numCtx: 16384, activeThreads: 4, activeModel: 'm' } as never,
    toolCtx: { mission: { id: 'm1' } as never, workspaceRoot: workspace, compiledSchema: null },
  });
  assert.equal(verdicts.length, 1);
  assert.equal(fakeOllama.requests.length, 2, 'con max_tool_steps 3 si ferma comunque dopo il primo tool');
  assert.equal(typeof fakeOllama.requests[1].format, 'object');
  assert.ok(metrics.logs.some((l) => /stop ai tool/.test(l.msg)));
  await fs.rm(workspace, { recursive: true, force: true });
});
