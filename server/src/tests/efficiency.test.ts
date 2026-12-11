import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  compressLinesForAudit,
  defaultCompressOptions,
  stripClassNameValues,
} from '../adapters/codeCompressor.js';
import { normalizeModelFilePath, resolveFindingEvidence } from '../orchestrator/findingEvidence.js';
import { MAX_FINDINGS_PER_RUN, SPECIALIST_OUTPUT_JSON_SCHEMA } from '../orchestrator/runner.js';

const SAMPLE_TSX = [
  "import { useState } from 'react';", // 1
  'import {', // 2
  '  Foo,', // 3
  '  Bar,', // 4
  "} from './x';", // 5
  '', // 6
  'export function Page() {', // 7
  '  const [a, setA] = useState(0);', // 8
  '', // 9
  '  return (', // 10
  '    <div className="flex items-center gap-2 rounded-lg border p-4">', // 11
  '      <span className={`text-sm ${a > 0 ? "text-red-400" : "text-slate-400"} font-medium`}>{a}</span>', // 12
  "      <button className='px-2' onClick={() => setA(a + 1)}>+</button>", // 13
  '    </div>', // 14
  '  );', // 15
  '}', // 16
];

test('compressLinesForAudit conserva i numeri di riga originali e omette vuote/import', () => {
  const out = compressLinesForAudit(SAMPLE_TSX, 1, defaultCompressOptions('client/src/pages/Page.tsx'));
  const lines = out.text.split('\n');
  assert.equal(lines[0], '7: export function Page() {');
  assert.equal(lines[1], '8: const [a, setA] = useState(0);');
  assert.ok(!out.text.includes('import'), 'gli import (anche multi-riga) vanno omessi');
  assert.ok(!out.text.includes("'./x'"), 'la coda dell import multi-riga va omessa');
  assert.ok(out.text.includes('11: <div className=…>'));
  assert.ok(out.text.includes('${a > 0 ? "text-red-400" : "text-slate-400"}'), 'le espressioni nei template restano');
  assert.ok(out.text.includes("13: <button className=… onClick={() => setA(a + 1)}>+</button>"));
  assert.equal(out.keptLines + out.omittedLines, SAMPLE_TSX.length);
});

test('compressLinesForAudit rispetta startLine per chunk successivi', () => {
  const out = compressLinesForAudit(['', '  return x;'], 321, {});
  assert.equal(out.text, '322: return x;');
});

test('defaultCompressOptions non tocca className/import su SQL e JSON', () => {
  assert.deepEqual(defaultCompressOptions('supabase/migrations/001.sql'), {
    dropClassNames: false,
    dropImports: false,
  });
  const sql = compressLinesForAudit(['import_batch text,', '  className text'], 1, defaultCompressOptions('a.sql'));
  assert.equal(sql.text, '1: import_batch text,\n2: className text');
});

test('stripClassNameValues gestisce virgolette, apici e template senza espressioni', () => {
  assert.equal(stripClassNameValues('<a className="x y">'), '<a className=…>');
  assert.equal(stripClassNameValues("<a className={'x y'}>"), '<a className=…>');
  assert.equal(stripClassNameValues('<a className={`x y`}>'), '<a className=…>');
});

test('la compressione riduce sensibilmente una pagina React tipica', () => {
  const page = Array.from({ length: 50 }, (_, i) =>
    `        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-200">{item${i}}</div>`
  );
  const raw = page.map((l, i) => `${i + 1}: ${l}`).join('\n');
  const compressed = compressLinesForAudit(page, 1, defaultCompressOptions('Page.tsx')).text;
  assert.ok(compressed.length < raw.length * 0.4, `atteso < 40%, ottenuto ${compressed.length}/${raw.length}`);
});

test('resolveFindingEvidence ricava lo snippet reale e scarta righe/file inesistenti', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ev-'));
  await fs.mkdir(path.join(root, 'server/src'), { recursive: true });
  const fileLines = Array.from({ length: 30 }, (_, i) => `const v${i + 1} = ${i + 1};`);
  await fs.writeFile(path.join(root, 'server/src/a.ts'), fileLines.join('\n'));

  const ok = await resolveFindingEvidence(root, { file_path: './server/src/a.ts:10', line_start: 10, line_end: 25 });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.targetRef, 'server/src/a.ts:10-25');
    assert.equal(ok.snippet.split('\n').length, 8, 'snippet limitato a 8 righe');
    assert.ok(ok.snippet.startsWith('10: const v10 = 10;'));
  }

  const outOfRange = await resolveFindingEvidence(root, { file_path: 'server/src/a.ts', line_start: 400 });
  assert.equal(outOfRange.ok, false);

  const missing = await resolveFindingEvidence(root, { file_path: 'server/src/nope.ts', line_start: 1 });
  assert.equal(missing.ok, false);

  const traversal = await resolveFindingEvidence(root, { file_path: '../../etc/passwd', line_start: 1 });
  assert.equal(traversal.ok, false);

  const clamped = await resolveFindingEvidence(root, { file_path: `${root}/server/src/a.ts`, line_start: 28, line_end: 99 });
  assert.equal(clamped.ok, true);
  if (clamped.ok) assert.equal(clamped.lineEnd, 30);

  await fs.rm(root, { recursive: true, force: true });
});

test('normalizeModelFilePath ripulisce i path proposti dal modello', () => {
  assert.equal(normalizeModelFilePath('./client/src/x.tsx', '/data/w/m1'), 'client/src/x.tsx');
  assert.equal(normalizeModelFilePath('/data/w/m1/client/x.tsx', '/data/w/m1'), 'client/x.tsx');
  assert.equal(normalizeModelFilePath('client/x.tsx:12-20', '/data/w/m1'), 'client/x.tsx');
});

test('lo schema di output degli specialisti e minimo e limitato', () => {
  const findings = (SPECIALIST_OUTPUT_JSON_SCHEMA.properties as Record<string, { maxItems: number; items: { properties: Record<string, unknown>; required: string[] } }>).findings;
  assert.equal(findings.maxItems, MAX_FINDINGS_PER_RUN);
  assert.ok(!('snippet' in findings.items.properties), 'lo snippet non va chiesto al modello');
  assert.ok(!('suggested_fix' in findings.items.properties), 'il fix non va chiesto agli specialisti');
  assert.ok(findings.items.required.includes('line_start'));
});
