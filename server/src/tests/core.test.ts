import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  chunkTypeScriptFile,
  gitCodebaseAdapter,
} from '../adapters/gitCodebaseAdapter.js';
import {
  compileSqlMigrations,
  formatTableSchemaSummary,
} from '../adapters/sqlSchemaCompactor.js';
import { computeFindingFingerprint } from '../orchestrator/fingerprint.js';
import { extractJsonObject } from '../orchestrator/runner.js';
import type { Mission } from '../types.js';

const REAL_EWM_PATH =
  '/Users/paolo/Desktop/Lavoro/Eco Waste Management/Software & Sviluppo/Platform EWM Amministrazione/Piattaforma nuova';

test('computeFindingFingerprint ignores line shifts for semantic deduplication', () => {
  const fp1 = computeFindingFingerprint({
    category: 'security',
    targetRef: 'server/src/modules/citizens/routes.ts:42-55',
    symbol: 'updateCitizenHandler',
    title: 'Missing workspace check in updateCitizenHandler',
  });
  const fp2 = computeFindingFingerprint({
    category: 'security',
    targetRef: 'server/src/modules/citizens/routes.ts:68-80',
    symbol: 'updateCitizenHandler',
    title: 'Missing workspace check in updateCitizenHandler',
  });
  assert.equal(fp1, fp2);
});

test('extractJsonObject parses fenced and noisy LLM JSON output', () => {
  const raw = 'Ecco la mia analisi:\n```json\n{"findings":[{"title":"Test"}]}\n```\nFinito.';
  const parsed = extractJsonObject(raw) as { findings: Array<{ title: string }> };
  assert.equal(parsed.findings[0].title, 'Test');
});

test('chunkTypeScriptFile splits mega files cleanly on AST boundaries', () => {
  const sample = Array.from({ length: 700 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const chunks = chunkTypeScriptFile(sample, 'big.ts', 300);
  assert.ok(chunks.length >= 2);
  assert.equal(chunks[0].startLine, 1);
  assert.ok(chunks[0].endLine <= 300);
});

test('SQL Schema Compactor & GitCodebaseAdapter work read-only on real piattaforma-EWM', async (t) => {
  if (!fs.existsSync(REAL_EWM_PATH)) {
    t.skip('Local piattaforma-EWM folder not present');
    return;
  }

  const migrationsDir = path.join(REAL_EWM_PATH, 'client', 'supabase', 'migrations');
  const t0 = Date.now();
  const schema = await compileSqlMigrations(migrationsDir);
  const elapsedMs = Date.now() - t0;

  assert.ok(schema.migrationCount >= 300, `Expected >= 300 migrations, got ${schema.migrationCount}`);
  assert.ok(schema.tables.size >= 15, `Expected >= 15 compiled tables, got ${schema.tables.size}`);
  assert.ok(elapsedMs < 5000, `Expected fast compilation, took ${elapsedMs}ms`);

  const firstTable = Array.from(schema.tables.keys())[0];
  const summary = formatTableSchemaSummary(schema, firstTable);
  assert.ok(summary.includes(firstTable));

  const mockMission: Mission = {
    id: '00000000-0000-0000-0000-000000000001',
    name: 'Audit piattaforma-EWM (local test)',
    description: 'Read-only test',
    adapter_type: 'git_codebase',
    config_json: {
      repo_url: '',
      branch: 'demo',
      local_path: REAL_EWM_PATH,
      max_pack_chars: 26000,
    },
    enabled: true,
    last_cursor: 'test-cursor',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const units = await gitCodebaseAdapter.discoverWorkUnits(mockMission);
  assert.ok(units.length >= 10, `Expected >= 10 work units, got ${units.length}`);

  const sliceUnit = units.find((u) => u.unit_type === 'slice');
  assert.ok(sliceUnit, 'Expected at least one vertical slice unit');

  const pack = await gitCodebaseAdapter.buildContextPack(mockMission, sliceUnit);
  assert.ok(pack.content.length > 200);
  assert.ok(pack.content.length <= 32_000, `Context pack exceeded budget: ${pack.content.length}`);

  console.log(
    `[test] Compiled ${schema.migrationCount} SQL migrations -> ${schema.tables.size} tables (${schema.warnings.length} RLS warnings) in ${elapsedMs}ms; discovered ${units.length} work units; sample pack "${pack.title}" ~${pack.estimatedTokens} tokens.`
  );
});
