/**
 * Copertura completa dei file lunghi, esclusione dei percorsi senza valore, salto delle unita invariate,
 * contesto per l'AI di frontiera e riapertura dei falsi positivi (dicembre 2026).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chunkSourceFile, collectBoundaries, findEnclosingBlock } from '../adapters/codeStructure.js';
import { gitCodebaseAdapter, packSegmentsIntoUnits, type UnitSegment } from '../adapters/gitCodebaseAdapter.js';
import { buildPathFilter, globToRegExp } from '../adapters/pathFilters.js';
import { buildFrontierContext, codeHashFromContent } from '../orchestrator/codeContext.js';
import {
  isAgentDueForUnit,
  pickNextDeterministicWork,
  unitsWithPendingWork,
} from '../orchestrator/coverage.js';
import { buildRotatingFallbackTasks, resolvePlannedTasksStrict } from '../orchestrator/plannerLogic.js';
import type { Agent, Mission, WorkUnit } from '../types.js';

// ---------- filtri sui percorsi ----------

test('globToRegExp gestisce **, * e cartelle', () => {
  assert.ok(globToRegExp('**/docs/**').test('client/docs/a/b.ts'));
  assert.ok(globToRegExp('**/docs/**').test('docs/x.sql'));
  assert.ok(!globToRegExp('**/docs/**').test('client/src/docsViewer.tsx'));
  assert.ok(globToRegExp('_demo*/**').test('_demo_video/src/x.ts'));
  assert.ok(globToRegExp('**/*.min.js').test('a/b/c.min.js'));
});

test('buildPathFilter esclude docs, demo, nativi e JSON di dati ma tiene i manifest', () => {
  const f = buildPathFilter({ exclude_globs: ['legacy/**'] });
  for (const p of [
    'docs/collaudo-20261027/sviluppo/x.sql',
    'client/docs/collaudo-1/a.json',
    '_demo_foreign/00_workspace.sql',
    'ewm-platform/ios/ewm/Info.json',
    'client/src/data/comuni.json',
    'legacy/old.ts',
  ]) {
    assert.ok(f.excludesFile(p), `${p} dovrebbe essere escluso`);
  }
  for (const p of ['client/package.json', 'client/tsconfig.node.json', 'client/vercel.json', 'server/src/index.ts']) {
    assert.ok(!f.excludesFile(p), `${p} dovrebbe restare`);
  }
  assert.ok(f.excludesDir('client/docs'));
  assert.ok(f.excludesDir('_demo_video'));
  assert.ok(!f.excludesDir('client/src'));
  const noDefaults = buildPathFilter({ use_default_excludes: false });
  assert.ok(!noDefaults.excludesFile('docs/x.ts'));
});

// ---------- chunking e copertura ----------

function bigComponent(lines: number): string {
  const body: string[] = ['export function EditPage() {'];
  for (let i = 0; body.length < lines - 2; i++) {
    body.push(`  const handler${i} = () => {`, `    console.log(${i});`, '  };');
  }
  body.push('  return null;', '}');
  return body.join('\n');
}

test('chunkSourceFile spezza un componente da 700 righe sui confini annidati, non a righe fisse', () => {
  const src = bigComponent(700);
  const total = src.split('\n').length;
  const segs = chunkSourceFile(src, 'client/src/pages/edit.tsx', 320);
  assert.ok(segs.length >= 3);
  assert.equal(segs[0].startLine, 1);
  assert.equal(segs[segs.length - 1].endLine, total);
  const boundaries = collectBoundaries(src, 'client/src/pages/edit.tsx');
  for (let i = 1; i < segs.length; i++) {
    assert.equal(segs[i].startLine, segs[i - 1].endLine + 1, 'segmenti contigui');
    assert.ok(boundaries.has(segs[i].startLine), `il segmento ${i} deve iniziare su un confine AST`);
    assert.ok(segs[i - 1].endLine - segs[i - 1].startLine + 1 <= 320);
  }
});

test('packSegmentsIntoUnits rispetta budget e numero massimo di file', () => {
  const segs = Array.from({ length: 10 }, (_, i) => ({ file: `f${i}.ts`, chars: 4000 }));
  const units = packSegmentsIntoUnits(segs, 10_000, 8);
  assert.equal(units.length, 5);
  for (const u of units) assert.ok(u.reduce((a, s) => a + s.chars, 0) <= 10_000);
  const many = packSegmentsIntoUnits(Array.from({ length: 10 }, (_, i) => ({ file: `g${i}.ts`, chars: 10 })), 1e6, 8);
  assert.deepEqual(many.map((u) => u.length), [8, 2]);
  const huge = packSegmentsIntoUnits([{ file: 'a', chars: 50_000 }, { file: 'b', chars: 10 }], 10_000, 8);
  assert.equal(huge.length, 2, 'un segmento oltre budget sta da solo');
});

async function makeRepo(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ewm-cov-'));
  const w = async (rel: string, content: string) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  await w('client/src/pages/vehicles/edit.tsx', bigComponent(1060));
  await w('client/src/pages/vehicles/list.tsx', 'export const List = () => null;\n');
  await w('client/src/services/api.ts', [
    'export async function saveVehicle(id: string, data: unknown) {',
    '  return fetch(`/api/vehicles/${id}`, { method: "POST", body: JSON.stringify(data) });',
    '}',
    '',
  ].join('\n'));
  await w('client/src/pages/vehicles/form.tsx', [
    "import { saveVehicle } from '../../services/api';",
    'export function Form() {',
    "  void saveVehicle('1', {});",
    '  return null;',
    '}',
  ].join('\n'));
  await w('server/src/routes/vehicles.ts', [
    "import { Router } from 'express';",
    'export const router = Router();',
    "router.post('/api/vehicles/:id', async (req, res) => {",
    '  res.json({ ok: true, id: req.params.id });',
    '});',
  ].join('\n'));
  await w('docs/collaudo-1/check.ts', 'export const x = 1;\n');
  await w('_demo_video/src/a.ts', 'export const y = 2;\n');
  await w('client/src/data/comuni.json', '{"a":1}');
  await w('client/package.json', '{"name":"c"}');
  return root;
}

function missionFor(root: string, maxPackChars = 26_000): Mission {
  return {
    id: '00000000-0000-0000-0000-0000000000aa',
    name: 'test',
    description: '',
    adapter_type: 'git_codebase',
    config_json: { repo_url: '', branch: 'main', local_path: root, max_pack_chars: maxPackChars },
    enabled: true,
    last_cursor: 'x',
    created_at: '',
    updated_at: '',
  };
}

test('discoverWorkUnits copre ogni riga dei file inclusi ed esclude docs/demo/JSON di dati', async () => {
  const root = await makeRepo();
  const mission = missionFor(root);
  const units = await gitCodebaseAdapter.discoverWorkUnits(mission);
  const files = new Set(units.flatMap((u) => (u.metadata_json.files as string[]) ?? []));
  assert.ok(!Array.from(files).some((f) => f.startsWith('docs/') || f.startsWith('_demo')));
  assert.ok(!files.has('client/src/data/comuni.json'));
  assert.ok(files.has('client/package.json'));

  const covered = new Map<string, Set<number>>();
  for (const u of units) {
    for (const s of (u.metadata_json.segments as UnitSegment[] | undefined) ?? []) {
      const set = covered.get(s.file) ?? new Set<number>();
      for (let l = s.start; l <= s.end; l++) set.add(l);
      covered.set(s.file, set);
    }
  }
  const edit = covered.get('client/src/pages/vehicles/edit.tsx');
  assert.ok(edit, 'il file lungo deve stare in qualche unita');
  for (let l = 1; l <= 1060; l++) assert.ok(edit.has(l), `riga ${l} non coperta`);

  // Ogni pack sta nel budget e mostra davvero tutti i suoi segmenti
  for (const u of units) {
    const pack = await gitCodebaseAdapter.buildContextPack(mission, u);
    assert.ok(pack.content.length <= 26_000 + 2_000, `${u.unit_key}: pack ${pack.content.length}`);
    assert.ok(!pack.content.includes('SEGMENTI NON INCLUSI'), `${u.unit_key} non deve perdere segmenti`);
  }
  const later = units.find((u) =>
    ((u.metadata_json.segments as UnitSegment[]) ?? []).some((s) => s.file.endsWith('edit.tsx') && s.start > 1)
  );
  assert.ok(later);
  const pack = await gitCodebaseAdapter.buildContextPack(mission, later);
  assert.match(pack.content, /il segmento inizia dentro `EditPage`/);
});

test('buildContextPack elenca i segmenti oltre budget invece di saltarli in silenzio', async () => {
  const root = await makeRepo();
  const mission = missionFor(root, 3_000);
  const pack = await gitCodebaseAdapter.buildContextPack(mission, {
    unit_key: 'slice:x',
    unit_type: 'slice',
    title: 'x',
    content_hash: 'h',
    metadata_json: {
      files: ['client/src/pages/vehicles/edit.tsx', 'client/src/services/api.ts'],
      segments: [
        { file: 'client/src/pages/vehicles/edit.tsx', start: 1, end: 300, total: 1060 },
        { file: 'client/src/services/api.ts', start: 1, end: 4, total: 4 },
      ],
      tables: [],
    },
  });
  assert.match(pack.content, /SEGMENTI NON INCLUSI PER BUDGET/);
  assert.match(pack.content, /client\/src\/services\/api\.ts:L1-L4/);
});

// ---------- copertura per agente ----------

function agent(slug: string, order: number): Agent {
  return {
    id: `id-${slug}`,
    mission_id: 'm',
    name: slug,
    slug,
    role: slug,
    system_prompt: '',
    model_override: null,
    use_thinking: false,
    cycle_order: order,
    is_verifier: false,
    is_orchestrator: false,
    enabled: true,
    allowed_tools: [],
    max_tool_steps: 3,
    max_output_tokens: 1000,
  } as unknown as Agent;
}

function unit(key: string, analyzed: Record<string, string>, type: WorkUnit['unit_type'] = 'slice', last: string | null = null): WorkUnit {
  return {
    id: `u-${key}`,
    mission_id: 'm',
    unit_key: key,
    unit_type: type,
    title: key,
    content_hash: 'h',
    metadata_json: { files: [] },
    last_agent_order: 0,
    last_analyzed_at: last,
    analyzed_by: analyzed,
    created_at: '',
    updated_at: '',
  };
}

const NOW = new Date('2026-12-13T12:00:00Z');
const specialists = [agent('security', 1), agent('flows', 2), agent('costs', 3), agent('bugs', 4)];

test('isAgentDueForUnit: una volta per contenuto, rianalisi solo dopo N giorni, commit una volta sola', () => {
  const u = unit('a', { security: '2026-12-12T00:00:00Z' });
  assert.equal(isAgentDueForUnit(u, 'security', NOW, 30), false);
  assert.equal(isAgentDueForUnit(u, 'bugs', NOW, 30), true);
  const old = unit('b', { security: '2026-10-01T00:00:00Z' });
  assert.equal(isAgentDueForUnit(old, 'security', NOW, 30), true);
  assert.equal(isAgentDueForUnit(old, 'security', NOW, 0), false, '0 = mai rianalizzare');
  const commit = unit('commit:1', {}, 'commit_diff');
  assert.equal(isAgentDueForUnit(commit, 'bugs', NOW, 30), true);
  assert.equal(isAgentDueForUnit(unit('commit:2', { flows: '2026-12-13T00:00:00Z' }, 'commit_diff'), 'bugs', NOW, 30), false);
});

test('unitsWithPendingWork e vuoto quando tutto e coperto: niente Planner a vuoto', () => {
  const all = Object.fromEntries(specialists.map((s) => [s.slug, '2026-12-12T00:00:00Z']));
  const res = unitsWithPendingWork([unit('a', all), unit('b', all)], specialists, NOW, 30);
  assert.equal(res.units.length, 0);
  assert.equal(pickNextDeterministicWork([unit('a', all)], specialists, NOW, 30), null);
});

test('pickNextDeterministicWork: commit prima, poi unita iniziate, poi mai analizzate', () => {
  const units = [
    unit('never', {}),
    unit('started', { security: '2026-12-12T00:00:00Z' }, 'slice', '2026-12-12T00:00:00Z'),
  ];
  let next = pickNextDeterministicWork(units, specialists, NOW, 30);
  assert.equal(next?.unit.unit_key, 'started');
  assert.equal(next?.agent.slug, 'flows');
  next = pickNextDeterministicWork([...units, unit('commit:9', {}, 'commit_diff')], specialists, NOW, 30);
  assert.equal(next?.unit.unit_key, 'commit:9');
});

test('resolvePlannedTasksStrict rifiuta un agente che ha gia analizzato il codice invariato', () => {
  const u = unit('slice:a', { security: '2026-12-12T00:00:00Z' });
  const { dueByUnitId } = unitsWithPendingWork([u], specialists, NOW, 30);
  const isDue = (a: Agent, w: WorkUnit) => (dueByUnitId.get(w.id) ?? []).some((x) => x.id === a.id);
  const base = { unit_key: 'slice:a', priority: 50, title: 'Task di prova', brief: 'Brief di prova sufficiente', rationale: '' };
  const res = resolvePlannedTasksStrict(
    [
      { ...base, agent_slug: 'security' },
      { ...base, agent_slug: 'bugs' },
      { ...base, agent_slug: 'security', title: 'Follow-up', parent_finding_id: 'f1' },
    ],
    specialists,
    [u],
    new Set(['f1']),
    isDue
  );
  assert.deepEqual(res.accepted.map((t) => t.agent.slug), ['bugs', 'security']);
  assert.equal(res.accepted[1].parentFindingId, 'f1');
  assert.equal(res.rejectedReasons.length, 1);

  const fallback = buildRotatingFallbackTasks(specialists, [u], 0, 2, dueByUnitId);
  assert.ok(fallback.length >= 1);
  assert.ok(fallback.every((t) => t.agent.slug !== 'security'));
});

// ---------- contesto per l'AI di frontiera e hash dei falsi positivi ----------

test('findEnclosingBlock riconosce funzioni, arrow assegnate e handler di rotta', () => {
  const src = [
    'export async function saveVehicle(id: string) {', // 1
    '  return id;', // 2
    '}', // 3
    'const computeTotal = (a: number) => {', // 4
    '  return a * 2;', // 5
    '};', // 6
    "router.post('/api/vehicles/:id', async (req, res) => {", // 7
    '  res.json({});', // 8
    '});', // 9
  ].join('\n');
  assert.deepEqual(
    (({ label, startLine, endLine, searchTerm }) => ({ label, startLine, endLine, searchTerm }))(findEnclosingBlock(src, 'a.ts', 2)!),
    { label: 'saveVehicle', startLine: 1, endLine: 3, searchTerm: 'saveVehicle' }
  );
  const arrow = findEnclosingBlock(src, 'a.ts', 5)!;
  assert.equal(arrow.label, 'computeTotal');
  assert.equal(arrow.startLine, 4);
  const route = findEnclosingBlock(src, 'a.ts', 8)!;
  assert.equal(route.label, "router.post('/api/vehicles/:id')");
  assert.equal(route.searchTerm, '/api/vehicles');
  assert.equal(route.searchIsIdentifier, false);
});

test('buildFrontierContext allega funzione intera e chiamanti, esclusa la definizione', async () => {
  const root = await makeRepo();
  const ctx = await buildFrontierContext(root, 'client/src/services/api.ts', 2, 2);
  assert.ok(ctx);
  assert.equal(ctx.label, 'saveVehicle');
  assert.match(ctx.code, /^1: export async function saveVehicle/);
  const callerFiles = ctx.callers.map((c) => c.file);
  assert.ok(callerFiles.includes('client/src/pages/vehicles/form.tsx'), JSON.stringify(ctx.callers));
  assert.ok(!ctx.callers.some((c) => c.file === 'client/src/services/api.ts' && c.line === 1));

  const route = await buildFrontierContext(root, 'server/src/routes/vehicles.ts', 4, 4);
  assert.ok(route);
  assert.ok(route.callers.some((c) => c.file === 'client/src/services/api.ts'), 'il client che chiama la rotta e nel blast radius');
});

test('codeHashFromContent: stabile se la funzione si sposta, cambia se cambia il corpo', () => {
  const fn = ['function check(x: number) {', '  return x > 0;', '}'];
  const a = codeHashFromContent(fn.join('\n'), 'a.ts', 2, 2);
  const shifted = codeHashFromContent(['// commento', '', ...fn].join('\n'), 'a.ts', 4, 4);
  assert.equal(a, shifted);
  const changed = codeHashFromContent(['function check(x: number) {', '  return x >= 0;', '}'].join('\n'), 'a.ts', 2, 2);
  assert.notEqual(a, changed);
});
