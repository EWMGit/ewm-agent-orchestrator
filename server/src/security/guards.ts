import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Risolve un percorso relativo dentro `root` bloccando sia path traversal (`..`)
 * sia symlink che puntano fuori dal workspace read-only (es. `/etc/passwd`, `/proc/self/environ`).
 */
export async function safeResolveInsideReal(root: string, relPath: string): Promise<string> {
  const cleaned = (relPath || '.').replace(/^\/+/, '');
  const resolvedRoot = path.resolve(root);
  const realRoot = await fs.realpath(resolvedRoot);
  const candidate = path.resolve(realRoot, cleaned);

  if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) {
    throw new Error('Accesso negato: percorso fuori dal workspace read-only');
  }

  const realTarget = await fs.realpath(candidate);
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
    throw new Error('Accesso negato: symlink punta fuori dal workspace read-only');
  }

  return realTarget;
}

const ALLOWED_GIT_HOSTS = new Set(['github.com']);

/**
 * Valida un URL Git prima di passarlo a `git clone/fetch`:
 * - Solo schema `https://` (blocca `file://`, `ssh://`, `ext::`, opzioni `--...`)
 * - Indica se il token PAT read-only puo essere inviato (solo verso host in allowlist, es. github.com)
 */
export function validateGitRepoUrl(rawUrl: string): {
  url: string;
  hostname: string;
  allowToken: boolean;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error('URL repository non valido');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`URL repository malformato: ${trimmed}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Protocollo Git non consentito (${parsed.protocol}): usare solo https://`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Non inserire credenziali inline nel repo_url');
  }
  const hostname = parsed.hostname.toLowerCase();
  return {
    url: parsed.toString(),
    hostname,
    allowToken: ALLOWED_GIT_HOSTS.has(hostname),
  };
}

/**
 * Sanitizza testo non fidato proveniente dal repo target (titoli finding, snippet, path)
 * prima di inserirlo nei prompt di Planner o Subagenti per mitigare prompt injection.
 */
export function sanitizeUntrustedText(input: string, maxLen = 400): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/<\/?(?:system|assistant|user|untrusted_data|code_context|instruction)[^>]*>/gi, '[tag]')
    .replace(/={3,}/g, '---')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}
