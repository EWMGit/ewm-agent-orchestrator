/**
 * Filtri sui percorsi del repository analizzato.
 *
 * L'export del 12/12/2026 mostrava 347 work unit, di cui 134 composte SOLO da materiale senza valore per
 * l'audit: report di collaudo in docs/, seed demo (_demo_*), progetti nativi iOS/Android e JSON di dati.
 * Ogni unit costa ~8 minuti di CPU per agente: escluderle libera circa il 40% di un giro completo.
 */

/** Esclusioni di default (in aggiunta a quelle della missione, disattivabili con use_default_excludes=false). */
export const DEFAULT_EXCLUDE_GLOBS: readonly string[] = [
  '**/docs/**',
  '_demo*/**',
  '**/ios/**',
  '**/android/**',
  '**/__mocks__/**',
  '**/mocks/**',
  '**/fixtures/**',
  '**/__fixtures__/**',
  '**/*.min.js',
];

/** Gli unici JSON che contano per l'audit: manifest delle dipendenze e configurazioni di build/deploy. */
const CONFIG_JSON_NAMES = new Set([
  'package.json',
  'vercel.json',
  'netlify.json',
  'firebase.json',
  'app.json',
  'capacitor.config.json',
  'supabase.json',
]);

export function isAuditableJson(relPath: string): boolean {
  const base = relPath.split('/').pop() ?? relPath;
  return CONFIG_JSON_NAMES.has(base) || /^tsconfig.*\.json$/.test(base);
}

/** Converte un glob (`**`, `*`, `?`) in RegExp ancorata sul percorso relativo con separatore `/`. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  const g = glob.trim().replace(/^\.\//, '').replace(/^\/+/, '');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        if (g[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
  }
  return new RegExp(`^${re}$`);
}

export interface PathFilter {
  /** true se il file va escluso dall'analisi */
  excludesFile(relPath: string): boolean;
  /** true se l'intera cartella va saltata durante la visita */
  excludesDir(relDir: string): boolean;
  globs: string[];
}

export function buildPathFilter(config: {
  exclude_globs?: unknown;
  use_default_excludes?: unknown;
}): PathFilter {
  const custom = Array.isArray(config.exclude_globs)
    ? config.exclude_globs.filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
    : [];
  const globs = [...(config.use_default_excludes === false ? [] : DEFAULT_EXCLUDE_GLOBS), ...custom];
  const regexes = globs.map(globToRegExp);
  const matches = (p: string) => regexes.some((r) => r.test(p));
  return {
    globs,
    excludesFile: (relPath) => {
      if (matches(relPath)) return true;
      if (relPath.endsWith('.json') && !isAuditableJson(relPath)) return true;
      return false;
    },
    // Una cartella e esclusa se un glob copre qualunque cosa al suo interno (es. "docs/**" su "docs/")
    excludesDir: (relDir) => matches(`${relDir.replace(/\/+$/, '')}/`),
  };
}

/** Glob in formato ripgrep (`!glob`) per tenere fuori le stesse cartelle dalle ricerche dei chiamanti. */
export function toRipgrepExcludeArgs(globs: readonly string[]): string[] {
  return globs.flatMap((g) => ['--glob', `!${g}`]);
}
