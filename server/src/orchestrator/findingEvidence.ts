import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolveInsideReal } from '../security/guards.js';

const MAX_EVIDENCE_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SNIPPET_LINES = 8;
const MAX_SNIPPET_LINE_CHARS = 180;

export interface FindingLocationInput {
  file_path?: string;
  line_start?: number;
  line_end?: number;
}

export type ResolvedEvidence =
  | {
      ok: true;
      filePath: string;
      lineStart: number;
      lineEnd: number;
      totalLines: number;
      snippet: string;
      targetRef: string;
    }
  | { ok: false; reason: string };

/** Normalizza il path indicato dal modello: rimuove ./, slash iniziali e l'eventuale prefisso del workspace. */
export function normalizeModelFilePath(raw: string, workspaceRoot: string): string {
  let p = raw.trim().replace(/\\/g, '/');
  const rootPosix = workspaceRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  if (rootPosix && p.startsWith(rootPosix + '/')) p = p.slice(rootPosix.length + 1);
  p = p.replace(/^\.\//, '').replace(/^\/+/, '');
  // Il modello a volte aggiunge ":riga" al path
  p = p.replace(/:\d+(-\d+)?$/, '');
  return p;
}

/**
 * Ricava lo snippet dalle righe REALI del file (invece di farlo scrivere al modello) e scarta
 * deterministicamente i finding che puntano a file inesistenti o a righe fuori dal file.
 */
export async function resolveFindingEvidence(
  workspaceRoot: string,
  input: FindingLocationInput
): Promise<ResolvedEvidence> {
  if (!input.file_path || !input.file_path.trim()) {
    return { ok: false, reason: 'file_path mancante' };
  }
  const relPath = normalizeModelFilePath(input.file_path, workspaceRoot);

  let fullPath: string;
  try {
    fullPath = await safeResolveInsideReal(workspaceRoot, relPath);
  } catch {
    return { ok: false, reason: `percorso non valido o fuori workspace: ${relPath}` };
  }

  let content: string;
  try {
    const st = await fs.stat(fullPath);
    if (!st.isFile()) return { ok: false, reason: `non e un file: ${relPath}` };
    if (st.size > MAX_EVIDENCE_FILE_BYTES) return { ok: false, reason: `file troppo grande: ${relPath}` };
    content = await fs.readFile(fullPath, 'utf8');
  } catch {
    return { ok: false, reason: `file inesistente: ${relPath}` };
  }

  const lines = content.split(/\r?\n/);
  const totalLines = lines.length;
  const start = Math.max(1, Math.floor(input.line_start ?? 1));
  if (start > totalLines) {
    return { ok: false, reason: `riga ${start} oltre la fine del file (${totalLines} righe): ${relPath}` };
  }
  const requestedEnd = Math.floor(input.line_end ?? start);
  const end = Math.min(totalLines, Math.max(start, requestedEnd));

  const snippetEnd = Math.min(end, start + MAX_SNIPPET_LINES - 1);
  const snippet = lines
    .slice(start - 1, snippetEnd)
    .map((l, i) => {
      const text = l.length > MAX_SNIPPET_LINE_CHARS ? `${l.slice(0, MAX_SNIPPET_LINE_CHARS)}…` : l;
      return `${start + i}: ${text}`;
    })
    .join('\n');

  const posixRel = relPath.split(path.sep).join('/');
  return {
    ok: true,
    filePath: posixRel,
    lineStart: start,
    lineEnd: end,
    totalLines,
    snippet,
    targetRef: end > start ? `${posixRel}:${start}-${end}` : `${posixRel}:${start}`,
  };
}
