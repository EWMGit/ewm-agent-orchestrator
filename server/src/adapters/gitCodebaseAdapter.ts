import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import { getConfig } from '../config.js';
import { safeResolveInsideReal, validateGitRepoUrl } from '../security/guards.js';
import {
  COMPRESSION_NOTE,
  compressLinesForAudit,
  defaultCompressOptions,
  formatRawNumberedLines,
} from './codeCompressor.js';
import type { GitCodebaseMissionConfig, Mission } from '../types.js';
import { chunkSourceFile, findEnclosingBlock, type SourceSegment } from './codeStructure.js';
import { buildPathFilter, type PathFilter } from './pathFilters.js';
import {
  compileSqlMigrations,
  formatTableSchemaSummary,
  type CompiledSqlSchema,
} from './sqlSchemaCompactor.js';
import type { ContextPack, DiscoveredWorkUnit, SourceAdapter, SyncResult } from './types.js';

const execFileAsync = promisify(execFile);

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.sql', '.json']);
const IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  'coverage',
  '.turbo',
  'public',
]);

interface CachedSchema {
  cursor: string;
  schema: CompiledSqlSchema;
}

function sha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16);
}

function normalizeDomainSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\.(ts|tsx|js|jsx)$/i, '')
    .replace(/(service|controller|routes|router|model|types|list|edit|create|show|page|view|utils|helper)s?$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/s$/, '');
}

/**
 * Chunking AST-aware di file lunghi: taglia sul confine meno profondo (top-level, poi metodi/istruzioni
 * annidate, poi elementi JSX), cosi anche un componente React da 600 righe non viene spezzato a righe fisse.
 */
export function chunkTypeScriptFile(
  content: string,
  filePath: string,
  maxLinesPerChunk = 380
): Array<{ startLine: number; endLine: number; text: string }> {
  const lines = content.split(/\r?\n/);
  return chunkSourceFile(content, filePath, maxLinesPerChunk).map((seg) => ({
    startLine: seg.startLine,
    endLine: seg.endLine,
    text: formatNumberedLines(lines.slice(seg.startLine - 1, seg.endLine), seg.startLine),
  }));
}

/** Righe massime di un segmento di file in una work unit. */
export const SEGMENT_MAX_LINES = 320;
/** File piu grandi di cosi (tipicamente generati o bundle) non vengono analizzati. */
const MAX_SOURCE_FILE_BYTES = 1024 * 1024;
/** Intestazione "## FILE ..." e recinto markdown di ogni segmento nel pack. */
const SEGMENT_OVERHEAD_CHARS = 160;

export interface UnitSegment {
  file: string;
  start: number;
  end: number;
  total: number;
}

interface MeasuredSegment extends UnitSegment {
  chars: number;
  hash: string;
}

/**
 * Raggruppa i segmenti in unita che stanno nel budget del Context Pack: niente piu file saltati in
 * silenzio a fine budget. Un segmento piu grande del budget forma un'unita da solo.
 */
export function packSegmentsIntoUnits<T extends { file: string; chars: number }>(
  segments: T[],
  budgetChars: number,
  maxFilesPerUnit: number
): T[][] {
  const units: T[][] = [];
  let current: T[] = [];
  let currentChars = 0;
  let currentFiles = new Set<string>();
  for (const seg of segments) {
    const addsFile = !currentFiles.has(seg.file);
    const wouldExceed =
      current.length > 0 &&
      (currentChars + seg.chars > budgetChars || (addsFile && currentFiles.size >= maxFilesPerUnit));
    if (wouldExceed) {
      units.push(current);
      current = [];
      currentChars = 0;
      currentFiles = new Set();
    }
    current.push(seg);
    currentChars += seg.chars;
    currentFiles.add(seg.file);
  }
  if (current.length > 0) units.push(current);
  return units;
}

function formatNumberedLines(lines: string[], startLine: number): string {
  return lines.map((line, i) => `${startLine + i}: ${line}`).join('\n');
}

/**
 * Controlli statici deterministici zero-install & zero-exec sul contenuto dei file del Context Pack.
 */
export function runDeterministicStaticChecks(
  files: Array<{ relPath: string; content: string; startLine?: number }>
): string[] {
  const hints: string[] = [];

  for (const { relPath, content, startLine } of files) {
    const lines = content.split(/\r?\n/);
    let anyCount = 0;

    lines.forEach((line, idx) => {
      const ln = (startLine ?? 1) + idx;
      if (/(service_role|sk_live_|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (RSA |EC )?PRIVATE KEY-----)/.test(line)) {
        hints.push(`[SECRET?] ${relPath}:${ln} — possibile credenziale o chiave sensibile nel sorgente`);
      }
      if (/dangerouslySetInnerHTML/.test(line)) {
        hints.push(`[XSS?] ${relPath}:${ln} — uso di dangerouslySetInnerHTML`);
      }
      if (/\.select\(\s*['"]\*['"]\s*\)/.test(line) && !/\.limit\(|\.single\(|\.maybeSingle\(|\.range\(/.test(lines.slice(idx, idx + 4).join(' '))) {
        hints.push(`[COST/SQL?] ${relPath}:${ln} — .select('*') senza .limit()/.range()/.single() vicino`);
      }
      if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(line)) {
        hints.push(`[BUG?] ${relPath}:${ln} — blocco catch vuoto che silenzia errori`);
      }
      if (/\bexec\s*\(|\bexecSync\s*\(/.test(line) && !relPath.includes('test')) {
        hints.push(`[SEC?] ${relPath}:${ln} — uso di child_process exec/execSync (verificare input sanitization)`);
      }
      if (/\bas\s+any\b|:\s*any\b/.test(line)) {
        anyCount++;
      }
    });

    if (anyCount >= 8) {
      hints.push(`[TYPE] ${relPath} — ${anyCount} occorrenze di 'any' (rischio bug di contratto/runtime)`);
    }
  }

  return hints.slice(0, 25);
}

export class GitCodebaseAdapter implements SourceAdapter {
  public readonly type = 'git_codebase';
  private schemaCache = new Map<string, CachedSchema>();
  /** Discovery per commit: rileggere e misurare ~800 file costa ~1 s di CPU, inutile se il commit e lo stesso. */
  private discoveryCache = new Map<string, { key: string; units: DiscoveredWorkUnit[] }>();

  public getWorkspaceRoot(mission: Mission): string {
    const cfg = mission.config_json as GitCodebaseMissionConfig;
    if (cfg.local_path) {
      return path.resolve(cfg.local_path);
    }
    return path.join(getConfig().WORKSPACES_DIR, mission.id);
  }

  private async runGit(
    args: string[],
    options?: { cwd?: string; allowToken?: boolean }
  ): Promise<string> {
    const rawToken = getConfig().GIT_READONLY_TOKEN?.trim().replace(/^["']|["']$/g, '') ?? '';
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    };

    let askpassPath: string | null = null;
    const isRemoteOp = args[0] === 'clone' || args[0] === 'fetch' || args[0] === 'ls-remote';
    if (rawToken && isRemoteOp && options?.allowToken === true) {
      // Usa GIT_ASKPASS vincolato SOLO a github.com: il token non viene mai inviato ad altri host né compare nei log
      askpassPath = path.join('/tmp', `ewm-askpass-${crypto.randomBytes(8).toString('hex')}.sh`);
      const script = [
        '#!/bin/sh',
        'case "$1" in',
        '  *github.com*)',
        '    case "$1" in',
        '      *Username*|*username*) printf "%s\\n" "x-access-token" ;;',
        '      *) printf "%s\\n" "$EWM_GIT_TOKEN" ;;',
        '    esac',
        '    ;;',
        '  *) printf "\\n" ;;',
        'esac',
        '',
      ].join('\n');
      await fs.writeFile(askpassPath, script, { mode: 0o700 });
      env.GIT_ASKPASS = askpassPath;
      env.EWM_GIT_TOKEN = rawToken;
    }

    try {
      const { stdout } = await execFileAsync('git', args, {
        cwd: options?.cwd,
        timeout: 120_000,
        maxBuffer: 15 * 1024 * 1024,
        env,
      });
      return stdout.trim();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeMsg = rawToken ? rawMsg.split(rawToken).join('[REDACTED]') : rawMsg;
      throw new Error(safeMsg);
    } finally {
      if (askpassPath) {
        await fs.unlink(askpassPath).catch(() => {});
      }
    }
  }

  public async sync(mission: Mission): Promise<SyncResult> {
    const cfg = mission.config_json as GitCodebaseMissionConfig;
    const workspaceRoot = this.getWorkspaceRoot(mission);

    // Modalita cartella locale read-only (per test/sviluppo locale senza clone)
    if (cfg.local_path) {
      let cursor = 'local';
      try {
        cursor = await this.runGit(['rev-parse', 'HEAD'], { cwd: workspaceRoot });
      } catch {
        cursor = `local-${Date.now()}`;
      }
      return { cursor, changed: cursor !== mission.last_cursor };
    }

    const validatedRepo = validateGitRepoUrl(cfg.repo_url);
    const branch = (cfg.branch || 'main').trim();
    if (!/^[a-zA-Z0-9._/-]+$/.test(branch) || branch.startsWith('-')) {
      throw new Error(`Nome branch non valido: ${branch}`);
    }
    await fs.mkdir(path.dirname(workspaceRoot), { recursive: true });

    let exists = false;
    try {
      await fs.access(path.join(workspaceRoot, '.git'));
      exists = true;
    } catch {
      exists = false;
    }

    if (!exists) {
      await this.runGit(
        [
          'clone',
          '--depth',
          '50',
          '--branch',
          branch,
          '--single-branch',
          '--',
          validatedRepo.url,
          workspaceRoot,
        ],
        { allowToken: validatedRepo.allowToken }
      );
    } else {
      await this.runGit(['fetch', 'origin', branch, '--depth', '50'], {
        cwd: workspaceRoot,
        allowToken: validatedRepo.allowToken,
      });
      await this.runGit(['reset', '--hard', `origin/${branch}`], { cwd: workspaceRoot });
    }

    const newCursor = await this.runGit(['rev-parse', 'HEAD'], { cwd: workspaceRoot });
    const changed = Boolean(mission.last_cursor && mission.last_cursor !== newCursor);

    let commitDiffUnit: DiscoveredWorkUnit | undefined;
    if (changed && mission.last_cursor) {
      try {
        const changedFilesRaw = await this.runGit(
          ['diff', '--name-only', `${mission.last_cursor}..${newCursor}`],
          { cwd: workspaceRoot }
        );
        const changedFiles = changedFilesRaw
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((f) => f && CODE_EXTENSIONS.has(path.extname(f)));

        if (changedFiles.length > 0) {
          commitDiffUnit = {
            unit_key: `commit:${newCursor.slice(0, 12)}`,
            unit_type: 'commit_diff',
            title: `Fast-Track Commit ${newCursor.slice(0, 8)} (${changedFiles.length} file)`,
            content_hash: newCursor,
            metadata_json: {
              from_sha: mission.last_cursor,
              to_sha: newCursor,
              files: changedFiles.slice(0, 30),
            },
          };
        }
      } catch {
        // Se il vecchio commit non e nello shallow clone, il deep sweep coprira le modifiche
      }
    }

    return { cursor: newCursor, changed: newCursor !== mission.last_cursor, commitDiffUnit };
  }

  public async getCompiledSqlSchema(mission: Mission): Promise<CompiledSqlSchema | null> {
    const workspaceRoot = this.getWorkspaceRoot(mission);
    const cursor = mission.last_cursor ?? 'local';
    const cached = this.schemaCache.get(mission.id);
    if (cached && cached.cursor === cursor) {
      return cached.schema;
    }

    const candidateDirs = [
      path.join(workspaceRoot, 'client', 'supabase', 'migrations'),
      path.join(workspaceRoot, 'supabase', 'migrations'),
      path.join(workspaceRoot, 'server', 'src', 'db', 'migrations'),
    ];

    for (const dir of candidateDirs) {
      try {
        const stat = await fs.stat(dir);
        if (stat.isDirectory()) {
          const schema = await compileSqlMigrations(dir);
          this.schemaCache.set(mission.id, { cursor, schema });
          return schema;
        }
      } catch {
        // try next
      }
    }
    return null;
  }

  private async walkSourceFiles(rootDir: string, filter: PathFilter, relBase = ''): Promise<string[]> {
    const results: string[] = [];
    const currentDir = path.join(rootDir, relBase);
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return results;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (IGNORE_DIRS.has(entry.name)) continue;
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        // Salta le cartelle migration SQL dalla lista di file sorgente (gestite dal SQL Schema Compactor)
        if (rel.endsWith('supabase/migrations')) continue;
        // Salta cartelle test
        if (entry.name === 'test' || entry.name === 'tests' || entry.name === '__tests__') continue;
        if (filter.excludesDir(rel)) continue;
        const nested = await this.walkSourceFiles(rootDir, filter, rel);
        results.push(...nested);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name);
        if (!CODE_EXTENSIONS.has(ext)) continue;
        if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(entry.name)) continue;
        if (entry.name === 'package-lock.json') continue;
        if (filter.excludesFile(rel)) continue;
        results.push(rel);
      }
    }
    return results;
  }

  /** Segmenti misurati (caratteri effettivi nel pack dopo la compressione) di un gruppo di file. */
  private async measureSegments(
    workspaceRoot: string,
    files: string[],
    compressCode: boolean
  ): Promise<MeasuredSegment[]> {
    const out: MeasuredSegment[] = [];
    for (const relPath of files) {
      let content: string;
      try {
        const fullPath = await safeResolveInsideReal(workspaceRoot, relPath);
        const st = await fs.stat(fullPath);
        if (st.size > MAX_SOURCE_FILE_BYTES) continue;
        content = await fs.readFile(fullPath, 'utf8');
      } catch {
        continue;
      }
      const lines = content.split(/\r?\n/);
      for (const seg of chunkSourceFile(content, relPath, SEGMENT_MAX_LINES)) {
        const segLines = lines.slice(seg.startLine - 1, seg.endLine);
        const text = compressCode
          ? compressLinesForAudit(segLines, seg.startLine, defaultCompressOptions(relPath)).text
          : formatRawNumberedLines(segLines, seg.startLine);
        out.push({
          file: relPath,
          start: seg.startLine,
          end: seg.endLine,
          total: lines.length,
          chars: text.length + SEGMENT_OVERHEAD_CHARS,
          hash: sha256(`${relPath}:${seg.startLine}-${seg.endLine}\n${segLines.join('\n')}`),
        });
      }
    }
    return out;
  }

  /** Crea le unita (una o piu "parti") di un gruppo di file, dimensionate sul budget reale del pack. */
  private buildPackedUnits(params: {
    keyBase: string;
    titleBase: string;
    unitType: 'slice' | 'worker';
    segments: MeasuredSegment[];
    budgetChars: number;
    maxFilesPerUnit: number;
    extraMetadata: Record<string, unknown>;
  }): DiscoveredWorkUnit[] {
    const groups = packSegmentsIntoUnits(params.segments, params.budgetChars, params.maxFilesPerUnit);
    return groups.map((group, idx) => {
      const multi = groups.length > 1;
      const files = Array.from(new Set(group.map((g) => g.file)));
      const segments: UnitSegment[] = group.map(({ file, start, end, total }) => ({ file, start, end, total }));
      return {
        unit_key: `${params.keyBase}${multi ? `-p${idx + 1}` : ''}`,
        unit_type: params.unitType,
        title: `${params.titleBase}${multi ? ` (parte ${idx + 1}/${groups.length})` : ''}`,
        content_hash: sha256(group.map((g) => g.hash).join('|') + JSON.stringify(params.extraMetadata)),
        metadata_json: { ...params.extraMetadata, files, segments },
      };
    });
  }

  /**
   * Scopre Work Units ottimizzate per CPU-only:
   * - Worker & Auth/Middleware critici
   * - Vertical Slices per dominio (server module + client service + pagine React + tabelle SQL correlate)
   * Ogni file lungo e diviso in segmenti AST e ogni unita e dimensionata sul budget reale del Context Pack:
   * tutto il codice incluso finisce davvero davanti al modello.
   */
  public async discoverWorkUnits(mission: Mission): Promise<DiscoveredWorkUnit[]> {
    const cfg = mission.config_json as GitCodebaseMissionConfig;
    // In modalita cartella locale i file cambiano senza commit: niente cache
    const cacheKey = cfg.local_path ? null : `${mission.last_cursor ?? ''}|${JSON.stringify(cfg)}`;
    const cached = this.discoveryCache.get(mission.id);
    if (cacheKey && cached && cached.key === cacheKey) {
      return cached.units.map((u) => ({ ...u, metadata_json: { ...u.metadata_json } }));
    }
    const units = await this.discoverWorkUnitsUncached(mission);
    if (cacheKey) this.discoveryCache.set(mission.id, { key: cacheKey, units });
    return units.map((u) => ({ ...u, metadata_json: { ...u.metadata_json } }));
  }

  private async discoverWorkUnitsUncached(mission: Mission): Promise<DiscoveredWorkUnit[]> {
    const cfg = mission.config_json as GitCodebaseMissionConfig;
    const workspaceRoot = this.getWorkspaceRoot(mission);
    const filter = buildPathFilter(cfg);
    const allFiles = await this.walkSourceFiles(workspaceRoot, filter);
    const schema = await this.getCompiledSqlSchema(mission);
    const compressCode = cfg.compress_code !== false;
    const maxChars = cfg.max_pack_chars ?? 26_000;
    // Margine per le intestazioni, la nota di compressione e gli hint statici
    const codeBudget = Math.floor(maxChars * 0.88);
    const units: DiscoveredWorkUnit[] = [];

    // 1. Worker, entrypoints e middleware auth/sicurezza
    const criticalInfraFiles = allFiles.filter(
      (f) =>
        /^server\/src\/(index|worker|.*-worker|ftpWatcher)\.ts$/.test(f) ||
        /^server\/src\/middlewares\//.test(f) ||
        /^server\/src\/routes\//.test(f) ||
        /^server\/src\/supabase\//.test(f) ||
        /^client\/src\/(authProvider|get_workspace)\.ts$/.test(f) ||
        /^client\/src\/contexts\//.test(f)
    );

    if (criticalInfraFiles.length > 0) {
      const segments = await this.measureSegments(workspaceRoot, criticalInfraFiles, compressCode);
      units.push(
        ...this.buildPackedUnits({
          keyBase: 'worker:core',
          titleBase: 'Core Auth, Middleware & Worker',
          unitType: 'worker',
          segments,
          budgetChars: codeBudget,
          maxFilesPerUnit: 6,
          extraMetadata: { tables: [] },
        })
      );
    }

    // 2. Vertical Slices per dominio (raggruppa server/src/modules/<dom> + client/src/services + client/src/pages/<dom>)
    const domainMap = new Map<string, Set<string>>();
    const assigned = new Set<string>(criticalInfraFiles);

    for (const file of allFiles) {
      if (assigned.has(file)) continue;

      let domain: string | null = null;
      const serverModMatch = file.match(/^server\/src\/modules\/([^/]+)/);
      const clientPageMatch = file.match(/^client\/src\/pages\/(?:rbac-pages\/[^/]+\/)?([^/]+)/);
      const clientSvcMatch = file.match(/^client\/src\/services\/([^/]+)/);

      if (serverModMatch) {
        domain = normalizeDomainSlug(serverModMatch[1]);
      } else if (clientPageMatch) {
        domain = normalizeDomainSlug(clientPageMatch[1]);
      } else if (clientSvcMatch) {
        domain = normalizeDomainSlug(clientSvcMatch[1]);
      }

      if (domain && domain.length >= 2) {
        let bucket = domainMap.get(domain);
        if (!bucket) {
          bucket = new Set<string>();
          domainMap.set(domain, bucket);
        }
        bucket.add(file);
        assigned.add(file);
      }
    }

    // File rimanenti (shared/hooks/components/utility) raggruppati per directory
    for (const file of allFiles) {
      if (assigned.has(file)) continue;
      const parts = file.split('/');
      const groupKey = `shared-${parts.slice(0, Math.min(3, parts.length - 1)).join('-')}`;
      let bucket = domainMap.get(groupKey);
      if (!bucket) {
        bucket = new Set<string>();
        domainMap.set(groupKey, bucket);
      }
      bucket.add(file);
    }

    const tableNames = schema ? Array.from(schema.tables.keys()) : [];

    for (const [domain, fileSet] of Array.from(domainMap.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      const files = Array.from(fileSet).sort();
      // Cerca tabelle SQL correlate al dominio
      const domainToken = domain.replace(/-/g, '_');
      const matchedTables = tableNames
        .filter((t) => t.includes(domainToken) || domainToken.includes(t))
        .slice(0, 5);
      // Lo schema SQL delle tabelle collegate occupa parte del budget del pack
      const sqlChars = schema
        ? matchedTables.reduce((acc, t) => acc + formatTableSchemaSummary(schema, t).length + 2, 0)
        : 0;

      const segments = await this.measureSegments(workspaceRoot, files, compressCode);
      if (segments.length === 0) continue;
      units.push(
        ...this.buildPackedUnits({
          keyBase: `slice:${domain}`,
          titleBase: `Vertical Slice: ${domain}`,
          unitType: 'slice',
          segments,
          budgetChars: Math.max(4_000, codeBudget - Math.min(sqlChars, Math.floor(maxChars * 0.3))),
          maxFilesPerUnit: 8,
          extraMetadata: { domain, tables: matchedTables },
        })
      );
    }

    // 3. Unita dedicata allo stato RLS/Schema SQL globale (se ci sono warning sulle migration)
    if (schema && schema.tables.size > 0) {
      const schemaHash = sha256(
        `${schema.migrationCount}:${schema.tables.size}:${schema.warnings.join('|')}`
      );
      units.push({
        unit_key: 'worker:sql-rls-audit',
        unit_type: 'worker',
        title: `Audit Schema SQL & Policy RLS (${schema.tables.size} tabelle / ${schema.migrationCount} migration)`,
        content_hash: schemaHash,
        metadata_json: {
          files: [],
          tables: Array.from(schema.tables.keys()).slice(0, 40),
          isSqlAudit: true,
        },
      });
    }

    return units;
  }

  /**
   * Assembla un Context Pack compatto (budget ~26k char ≈ 7-8K token)
   * per massimizzare il segnale per l'LLM mantenendo veloce il prefill su i7-7700.
   */
  public async buildContextPack(mission: Mission, unit: DiscoveredWorkUnit): Promise<ContextPack> {
    const cfg = mission.config_json as GitCodebaseMissionConfig;
    const maxChars = cfg.max_pack_chars ?? 26_000;
    // Compressione line-number preserving (default ON): meno token di prefill a parita di codice
    const compressCode = cfg.compress_code !== false;
    const workspaceRoot = this.getWorkspaceRoot(mission);
    const schema = await this.getCompiledSqlSchema(mission);

    const sections: string[] = [];
    const loadedFiles: Array<{ relPath: string; content: string; startLine: number }> = [];
    const filesIncluded: string[] = [];
    const omitted: string[] = [];
    let currentChars = 0;

    // A) Fast-track Commit Diff
    if (unit.unit_type === 'commit_diff') {
      const fromSha = String(unit.metadata_json.from_sha ?? '');
      const toSha = String(unit.metadata_json.to_sha ?? '');
      try {
        const diff = await this.runGit(['diff', '-U5', `${fromSha}..${toSha}`], {
          cwd: workspaceRoot,
        });
        const diffBudget = Math.floor(maxChars * 0.7);
        const clipped =
          diff.length > diffBudget
            ? `${diff.slice(0, diffBudget)}\n... [diff troncato per budget: ${diff.length - diffBudget} caratteri non mostrati, usa read_lines sui file elencati] ...`
            : diff;
        sections.push(`## GIT DIFF (${fromSha.slice(0, 8)}..${toSha.slice(0, 8)})\n\`\`\`diff\n${clipped}\n\`\`\``);
        currentChars += clipped.length;
      } catch {
        // ignore
      }
    }

    // B) Audit SQL / RLS globale o tabelle correlate allo slice
    const tables = (unit.metadata_json.tables as string[] | undefined) ?? [];
    if (schema) {
      if (unit.metadata_json.isSqlAudit) {
        const warningBlock =
          schema.warnings.length > 0
            ? `## AVVISI DETERMINISTICI RLS/SCHEMA (${schema.warnings.length})\n${schema.warnings
                .slice(0, 40)
                .map((w) => `- ${w}`)
                .join('\n')}`
            : 'Nessun avviso RLS macroscopico rilevato.';
        sections.push(warningBlock);
        currentChars += warningBlock.length;

        for (const t of tables) {
          const summary = formatTableSchemaSummary(schema, t);
          if (currentChars + summary.length > maxChars) break;
          sections.push(summary);
          currentChars += summary.length;
        }
      } else if (tables.length > 0) {
        const sqlHeader = ['## SCHEMA SQL & RLS EFFETTIVO (compilato da tutte le migration)'];
        for (const t of tables.slice(0, 5)) {
          sqlHeader.push(formatTableSchemaSummary(schema, t));
        }
        const sqlBlock = sqlHeader.join('\n\n');
        sections.push(sqlBlock);
        currentChars += sqlBlock.length;
      }
    }

    // C) Segmenti di codice dell'unita. Le unita create prima dei segmenti (o i commit diff) hanno solo
    // l'elenco dei file: per quelle si mostra il primo segmento di ciascun file.
    const files = (unit.metadata_json.files as string[] | undefined) ?? [];
    const declared = Array.isArray(unit.metadata_json.segments)
      ? (unit.metadata_json.segments as UnitSegment[])
      : null;
    const contentCache = new Map<string, string | null>();
    const readContent = async (relPath: string): Promise<string | null> => {
      if (contentCache.has(relPath)) return contentCache.get(relPath) ?? null;
      let value: string | null = null;
      try {
        const fullPath = await safeResolveInsideReal(workspaceRoot, relPath);
        value = await fs.readFile(fullPath, 'utf8');
      } catch {
        value = null;
      }
      contentCache.set(relPath, value);
      return value;
    };

    const plan: Array<SourceSegment & { file: string }> = [];
    if (declared) {
      for (const seg of declared) plan.push({ file: seg.file, startLine: seg.start, endLine: seg.end });
    } else {
      for (const relPath of files) {
        const content = await readContent(relPath);
        if (content == null) continue;
        const first = chunkSourceFile(content, relPath, SEGMENT_MAX_LINES)[0];
        plan.push({ file: relPath, startLine: first.startLine, endLine: first.endLine });
      }
    }

    for (const seg of plan) {
      const relPath = seg.file;
      if (currentChars >= maxChars - 1200) {
        omitted.push(`${relPath}:L${seg.startLine}-L${seg.endLine}`);
        continue;
      }
      const content = await readContent(relPath);
      if (content == null) continue;

      const allLines = content.split(/\r?\n/);
      const totalLines = allLines.length;
      const startLine = Math.min(Math.max(1, seg.startLine), totalLines);
      const endLine = Math.min(Math.max(startLine, seg.endLine), totalLines);
      const segLines = allLines.slice(startLine - 1, endLine);
      loadedFiles.push({ relPath, content: segLines.join('\n'), startLine });
      if (!filesIncluded.includes(relPath)) filesIncluded.push(relPath);

      const chunkText = compressCode
        ? compressLinesForAudit(segLines, startLine, defaultCompressOptions(relPath)).text
        : formatRawNumberedLines(segLines, startLine);

      const notes: string[] = [];
      if (startLine > 1) {
        const outer = findEnclosingBlock(content, relPath, startLine);
        if (outer && outer.startLine < startLine) {
          notes.push(`il segmento inizia dentro \`${outer.label}\` (L${outer.startLine}-L${outer.endLine})`);
        }
      }
      if (startLine > 1 || endLine < totalLines) {
        notes.push('le altre parti del file sono analizzate in unita separate: usa read_lines solo se servono');
      }

      let block = `## FILE: ${relPath} (totale ${totalLines} righe, mostrato L${startLine}-L${endLine}${
        notes.length > 0 ? ` — ${notes.join('; ')}` : ''
      })\n\`\`\`\n${chunkText}\n\`\`\``;

      const remaining = maxChars - currentChars;
      if (block.length > remaining) {
        block = `${block.slice(0, Math.max(800, remaining - 80))}\n... [troncato per budget token, usa read_lines] ...\n\`\`\``;
      }

      sections.push(block);
      currentChars += block.length;
    }

    if (omitted.length > 0) {
      sections.push(
        `## SEGMENTI NON INCLUSI PER BUDGET (leggili con read_lines se servono)\n${omitted.map((o) => `- ${o}`).join('\n')}`
      );
    }

    const staticHints = runDeterministicStaticChecks(loadedFiles);
    if (staticHints.length > 0) {
      sections.unshift(
        `## SEGNALAZIONI STATICHE DETERMINISTICHE (da verificare)\n${staticHints.map((h) => `- ${h}`).join('\n')}`
      );
    }

    if (compressCode && filesIncluded.length > 0) {
      sections.unshift(`> ${COMPRESSION_NOTE}`);
    }

    const finalContent = sections.join('\n\n');
    return {
      title: unit.title,
      summary: `${filesIncluded.length} file inclusi${omitted.length > 0 ? ` (${omitted.length} segmenti oltre budget, elencati)` : ''}, ${tables.length} tabelle SQL collegate, ${staticHints.length} hint statici`,
      content: finalContent,
      staticHints,
      estimatedTokens: Math.ceil(finalContent.length / 3.6),
      filesIncluded,
    };
  }
}

export const gitCodebaseAdapter = new GitCodebaseAdapter();
