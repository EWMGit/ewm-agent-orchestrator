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
 * Chunking AST-aware di file TypeScript/TSX molto lunghi (es. >450 righe)
 * per evitare prefill lenti su CPU e rispettare il budget token.
 */
export function chunkTypeScriptFile(
  content: string,
  filePath: string,
  maxLinesPerChunk = 380
): Array<{ startLine: number; endLine: number; text: string }> {
  const lines = content.split(/\r?\n/);
  if (lines.length <= maxLinesPerChunk) {
    return [{ startLine: 1, endLine: lines.length, text: formatNumberedLines(lines, 1) }];
  }

  // Trova i confini top-level via TypeScript Compiler API (read-only, zero esecuzione)
  const boundaries: number[] = [1];
  try {
    const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, false);
    for (const stmt of sf.statements) {
      const { line } = sf.getLineAndCharacterOfPosition(stmt.getStart(sf));
      const oneBased = line + 1;
      if (oneBased > 1) boundaries.push(oneBased);
    }
  } catch {
    // fallback a chunking per righe fisse
  }

  const chunks: Array<{ startLine: number; endLine: number; text: string }> = [];
  let chunkStart = 1;

  while (chunkStart <= lines.length) {
    const idealEnd = Math.min(lines.length, chunkStart + maxLinesPerChunk - 1);
    let chosenEnd = idealEnd;

    if (idealEnd < lines.length) {
      // Cerca il confine AST piu vicino prima di idealEnd (almeno 180 righe)
      const candidates = boundaries.filter(
        (b) => b > chunkStart + 160 && b <= idealEnd + 1
      );
      if (candidates.length > 0) {
        chosenEnd = candidates[candidates.length - 1] - 1;
      }
    }

    const slice = lines.slice(chunkStart - 1, chosenEnd);
    chunks.push({
      startLine: chunkStart,
      endLine: chosenEnd,
      text: formatNumberedLines(slice, chunkStart),
    });

    chunkStart = chosenEnd + 1;
  }

  return chunks;
}

function formatNumberedLines(lines: string[], startLine: number): string {
  return lines.map((line, i) => `${startLine + i}: ${line}`).join('\n');
}

/**
 * Controlli statici deterministici zero-install & zero-exec sul contenuto dei file del Context Pack.
 */
export function runDeterministicStaticChecks(
  files: Array<{ relPath: string; content: string }>
): string[] {
  const hints: string[] = [];

  for (const { relPath, content } of files) {
    const lines = content.split(/\r?\n/);
    let anyCount = 0;

    lines.forEach((line, idx) => {
      const ln = idx + 1;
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

  private async walkSourceFiles(rootDir: string, relBase = ''): Promise<string[]> {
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
        const nested = await this.walkSourceFiles(rootDir, rel);
        results.push(...nested);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name);
        if (!CODE_EXTENSIONS.has(ext)) continue;
        if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(entry.name)) continue;
        if (entry.name === 'package-lock.json') continue;
        results.push(rel);
      }
    }
    return results;
  }

  /**
   * Scopre Work Units ottimizzate per CPU-only:
   * - Worker & Auth/Middleware critici
   * - Vertical Slices per dominio (server module + client service + pagine React chunkate + tabelle SQL correlate)
   */
  public async discoverWorkUnits(mission: Mission): Promise<DiscoveredWorkUnit[]> {
    const workspaceRoot = this.getWorkspaceRoot(mission);
    const allFiles = await this.walkSourceFiles(workspaceRoot);
    const schema = await this.getCompiledSqlSchema(mission);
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
      // Raggruppa in batch da max 6 file per restare nel budget token
      for (let i = 0; i < criticalInfraFiles.length; i += 6) {
        const batch = criticalInfraFiles.slice(i, i + 6);
        const batchHash = await this.hashFiles(workspaceRoot, batch);
        units.push({
          unit_key: `worker:core-${Math.floor(i / 6) + 1}`,
          unit_type: 'worker',
          title: `Core Auth, Middleware & Worker #${Math.floor(i / 6) + 1}`,
          content_hash: batchHash,
          metadata_json: { files: batch, tables: [] },
        });
      }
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
        .slice(0, 6);

      // Suddivide domini molto grandi in sub-slice da max 8 file ciascuna
      for (let i = 0; i < files.length; i += 8) {
        const partFiles = files.slice(i, i + 8);
        const partIdx = Math.floor(i / 8) + 1;
        const suffix = files.length > 8 ? `-p${partIdx}` : '';
        const hash = await this.hashFiles(workspaceRoot, partFiles);

        units.push({
          unit_key: `slice:${domain}${suffix}`,
          unit_type: 'slice',
          title: `Vertical Slice: ${domain}${files.length > 8 ? ` (parte ${partIdx})` : ''}`,
          content_hash: hash,
          metadata_json: {
            domain,
            files: partFiles,
            tables: matchedTables,
          },
        });
      }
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

  private async hashFiles(root: string, relPaths: string[]): Promise<string> {
    const h = crypto.createHash('sha256');
    for (const rel of relPaths) {
      try {
        const stat = await fs.stat(path.join(root, rel));
        h.update(`${rel}:${stat.size}:${Math.floor(stat.mtimeMs)}`);
      } catch {
        h.update(`${rel}:missing`);
      }
    }
    return h.digest('hex').slice(0, 16);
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
    const loadedFiles: Array<{ relPath: string; content: string }> = [];
    const filesIncluded: string[] = [];
    let currentChars = 0;

    // A) Fast-track Commit Diff
    if (unit.unit_type === 'commit_diff') {
      const fromSha = String(unit.metadata_json.from_sha ?? '');
      const toSha = String(unit.metadata_json.to_sha ?? '');
      try {
        const diff = await this.runGit(['diff', '-U5', `${fromSha}..${toSha}`], {
          cwd: workspaceRoot,
        });
        const clipped = diff.slice(0, Math.floor(maxChars * 0.7));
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

    // C) File sorgente dello slice/worker (con chunking AST sui mega-file >380 righe)
    const files = (unit.metadata_json.files as string[] | undefined) ?? [];
    for (const relPath of files) {
      if (currentChars >= maxChars - 1200) break;
      let fullPath: string;
      try {
        fullPath = await safeResolveInsideReal(workspaceRoot, relPath);
      } catch {
        continue;
      }

      let content: string;
      try {
        content = await fs.readFile(fullPath, 'utf8');
      } catch {
        continue;
      }

      loadedFiles.push({ relPath, content });
      filesIncluded.push(relPath);

      const chunks = chunkTypeScriptFile(content, relPath, 320);
      const remaining = maxChars - currentChars;
      const firstChunk = chunks[0];
      const allLines = content.split(/\r?\n/);
      const totalLines = allLines.length;
      const chunkLines = allLines.slice(firstChunk.startLine - 1, firstChunk.endLine);
      const chunkText = compressCode
        ? compressLinesForAudit(chunkLines, firstChunk.startLine, defaultCompressOptions(relPath)).text
        : formatRawNumberedLines(chunkLines, firstChunk.startLine);

      let block = `## FILE: ${relPath} (totale ${totalLines} righe, mostrato L${firstChunk.startLine}-L${firstChunk.endLine}${
        chunks.length > 1 ? ` — usa tool read_lines per leggere il resto` : ''
      })\n\`\`\`\n${chunkText}\n\`\`\``;

      if (block.length > remaining) {
        block = `${block.slice(0, Math.max(800, remaining - 80))}\n... [troncato per budget token, usa read_lines] ...\n\`\`\``;
      }

      sections.push(block);
      currentChars += block.length;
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
      summary: `${filesIncluded.length} file inclusi, ${tables.length} tabelle SQL collegate, ${staticHints.length} hint statici`,
      content: finalContent,
      staticHints,
      estimatedTokens: Math.ceil(finalContent.length / 3.6),
      filesIncluded,
    };
  }
}

export const gitCodebaseAdapter = new GitCodebaseAdapter();
