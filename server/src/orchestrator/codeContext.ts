/**
 * Contesto di codice attorno a un finding, calcolato in modo deterministico (nessuna chiamata LLM):
 * - hash del blocco che contiene il finding, per riaprire un falso positivo quando quel codice cambia;
 * - funzione intera + chiamanti (blast radius) per l'export verso l'AI di frontiera.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { findEnclosingBlock, hashCode } from '../adapters/codeStructure.js';
import { DEFAULT_EXCLUDE_GLOBS, toRipgrepExcludeArgs } from '../adapters/pathFilters.js';
import { safeResolveInsideReal } from '../security/guards.js';
import { normalizeModelFilePath } from './findingEvidence.js';

const execFileAsync = promisify(execFile);

const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** Oltre questa lunghezza la funzione viene mostrata come finestra attorno al finding. */
export const MAX_FUNCTION_LINES = 150;
const WINDOW_MARGIN = 40;
export const MAX_CALLERS = 15;
/** Oltre questa lunghezza l'hash usa le sole righe del finding (una funzione enorme cambierebbe sempre). */
const MAX_HASH_BLOCK_LINES = 400;

async function readWorkspaceFile(workspaceRoot: string, relPath: string): Promise<string | null> {
  try {
    const full = await safeResolveInsideReal(workspaceRoot, relPath);
    const st = await fs.stat(full);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
    return await fs.readFile(full, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Hash del codice su cui poggia il finding: la funzione che lo contiene (stabile se si sposta di riga),
 * altrimenti le righe indicate. Null se il file non e leggibile.
 */
export async function computeFindingCodeHash(
  workspaceRoot: string,
  filePath: string,
  lineStart: number,
  lineEnd: number
): Promise<string | null> {
  const rel = normalizeModelFilePath(filePath, workspaceRoot);
  const content = await readWorkspaceFile(workspaceRoot, rel);
  if (content == null) return null;
  return codeHashFromContent(content, rel, lineStart, lineEnd);
}

export function codeHashFromContent(content: string, relPath: string, lineStart: number, lineEnd: number): string {
  const lines = content.split(/\r?\n/);
  const block = findEnclosingBlock(content, relPath, lineStart);
  if (block && block.endLine - block.startLine + 1 <= MAX_HASH_BLOCK_LINES) {
    return hashCode(lines.slice(block.startLine - 1, block.endLine).join('\n'));
  }
  const end = Math.min(Math.max(lineStart, lineEnd), lineStart + 40);
  return hashCode(lines.slice(lineStart - 1, end).join('\n'));
}

export interface CallerRef {
  file: string;
  line: number;
  text: string;
}

export interface FrontierContext {
  label: string;
  /** Estensione completa della funzione nel file */
  blockStartLine: number;
  blockEndLine: number;
  startLine: number;
  endLine: number;
  /** Codice numerato (testo originale, non compresso) */
  code: string;
  clipped: boolean;
  searchTerm: string | null;
  callers: CallerRef[];
  callersTruncated: boolean;
}

function numbered(lines: string[], start: number): string {
  return lines.map((l, i) => `${start + i}: ${l}`).join('\n');
}

async function findCallers(
  workspaceRoot: string,
  term: string,
  isIdentifier: boolean,
  defFile: string,
  defRange: [number, number]
): Promise<{ callers: CallerRef[]; truncated: boolean }> {
  const args = [
    '--no-follow',
    '--fixed-strings',
    '--line-number',
    '--no-heading',
    '--max-count',
    '3',
    '--max-columns',
    '220',
    ...(isIdentifier ? ['--word-regexp'] : []),
    '--glob',
    '*.{ts,tsx,js,jsx,mjs,cjs}',
    '--glob',
    '!node_modules/**',
    '--glob',
    '!dist/**',
    '--glob',
    '!**/*.test.*',
    '--glob',
    '!**/*.spec.*',
    ...toRipgrepExcludeArgs(DEFAULT_EXCLUDE_GLOBS),
    '--',
    term,
    '.',
  ];
  let stdout = '';
  try {
    ({ stdout } = await execFileAsync('rg', args, {
      cwd: workspaceRoot,
      timeout: 10_000,
      maxBuffer: 2 * 1024 * 1024,
    }));
  } catch (err) {
    const code = (err as { code?: number | string }).code;
    if (code === 1) return { callers: [], truncated: false };
    return { callers: [], truncated: false };
  }
  const callers: CallerRef[] = [];
  let total = 0;
  for (const raw of stdout.split(/\r?\n/)) {
    const m = raw.match(/^(.+?):(\d+):(.*)$/);
    if (!m) continue;
    const file = m[1].replace(/^\.\//, '').split(path.sep).join('/');
    const line = Number(m[2]);
    // La definizione stessa non e un chiamante
    if (file === defFile && line >= defRange[0] && line <= defRange[1]) continue;
    total++;
    if (callers.length < MAX_CALLERS) callers.push({ file, line, text: m[3].trim().slice(0, 200) });
  }
  return { callers, truncated: total > callers.length };
}

/** Funzione intera e chiamanti del codice citato da un finding. Null se il file non e analizzabile. */
export async function buildFrontierContext(
  workspaceRoot: string,
  filePath: string,
  lineStart: number,
  lineEnd: number
): Promise<FrontierContext | null> {
  const rel = normalizeModelFilePath(filePath, workspaceRoot);
  const content = await readWorkspaceFile(workspaceRoot, rel);
  if (content == null) return null;
  const lines = content.split(/\r?\n/);
  const block = findEnclosingBlock(content, rel, lineStart);
  if (!block) return null;

  let start = block.startLine;
  let end = block.endLine;
  let clipped = false;
  if (end - start + 1 > MAX_FUNCTION_LINES) {
    start = Math.max(block.startLine, lineStart - WINDOW_MARGIN);
    end = Math.min(block.endLine, Math.max(lineEnd, lineStart) + WINDOW_MARGIN);
    clipped = true;
  }

  const { callers, truncated } = block.searchTerm
    ? await findCallers(workspaceRoot, block.searchTerm, block.searchIsIdentifier, rel, [
        block.startLine,
        block.endLine,
      ])
    : { callers: [], truncated: false };

  return {
    label: block.label,
    blockStartLine: block.startLine,
    blockEndLine: block.endLine,
    startLine: start,
    endLine: end,
    code: numbered(lines.slice(start - 1, end), start),
    clipped,
    searchTerm: block.searchTerm,
    callers,
    callersTruncated: truncated,
  };
}
