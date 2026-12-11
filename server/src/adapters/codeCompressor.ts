/**
 * Compressione "line-number preserving" del codice per il Context Pack e per read_lines.
 *
 * Su CPU il costo dominante e il prefill: ogni token risparmiato nel prompt e tempo risparmiato.
 * Agli agenti di audit (sicurezza, flussi, costi, bug) non servono righe vuote, indentazione,
 * import e valori delle classi CSS (Tailwind), che nelle pagine React pesano il 30-40% dei token.
 *
 * Ogni riga mantenuta conserva il suo numero ORIGINALE, quindi line_start/line_end dei finding
 * restano esatti e confrontabili con il file reale.
 */

export interface CompressOptions {
  /** Sostituisce i valori di className con "…" (mantiene le espressioni ${...} dei template). Default true. */
  dropClassNames?: boolean;
  /** Omette le righe di import (anche multi-riga). Default true. */
  dropImports?: boolean;
}

export interface CompressedLines {
  text: string;
  keptLines: number;
  omittedLines: number;
}

const SCRIPT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

export function isScriptFile(relPath: string): boolean {
  return SCRIPT_EXT.test(relPath);
}

/** Opzioni di default in base al tipo di file: import/className solo su sorgenti JS/TS. */
export function defaultCompressOptions(relPath: string): CompressOptions {
  const script = isScriptFile(relPath);
  return { dropClassNames: script, dropImports: script };
}

const CLASSNAME_STRING = /className=(?:"[^"]*"|'[^']*'|\{\s*"[^"]*"\s*\}|\{\s*'[^']*'\s*\})/g;
const CLASSNAME_TEMPLATE = /className=\{\s*`([^`]*)`\s*\}/g;

export function stripClassNameValues(line: string): string {
  return line
    .replace(CLASSNAME_STRING, 'className=…')
    .replace(CLASSNAME_TEMPLATE, (_m, body: string) => {
      const exprs = body.match(/\$\{[^}]*\}/g) ?? [];
      return exprs.length > 0 ? `className={\`…${exprs.join('…')}…\`}` : 'className=…';
    });
}

/**
 * Comprime un intervallo di righe. `startLine` e il numero (1-based) della prima riga di `lines`.
 */
export function compressLinesForAudit(
  lines: string[],
  startLine: number,
  opts: CompressOptions = {}
): CompressedLines {
  const dropClassNames = opts.dropClassNames ?? true;
  const dropImports = opts.dropImports ?? true;

  const out: string[] = [];
  let omitted = 0;
  let inImport = false;

  lines.forEach((raw, idx) => {
    const lineNo = startLine + idx;
    const trimmed = raw.trim();

    if (!trimmed) {
      omitted++;
      return;
    }

    if (dropImports) {
      if (inImport) {
        omitted++;
        if (/\bfrom\s+['"][^'"]+['"]\s*;?\s*$/.test(trimmed) || /;\s*$/.test(trimmed)) {
          inImport = false;
        }
        return;
      }
      if (/^import\s/.test(trimmed) || /^import\s*\{/.test(trimmed)) {
        omitted++;
        const complete =
          /\bfrom\s+['"][^'"]+['"]\s*;?\s*$/.test(trimmed) || /^import\s+['"][^'"]+['"]\s*;?\s*$/.test(trimmed);
        if (!complete) inImport = true;
        return;
      }
    }

    const body = dropClassNames ? stripClassNameValues(trimmed) : trimmed;
    out.push(`${lineNo}: ${body}`);
  });

  return { text: out.join('\n'), keptLines: out.length, omittedLines: omitted };
}

/** Formato non compresso (usato quando la compressione e disattivata per la missione o richiesta raw). */
export function formatRawNumberedLines(lines: string[], startLine: number): string {
  return lines.map((line, i) => `${startLine + i}: ${line}`).join('\n');
}

export const COMPRESSION_NOTE =
  'Formato codice: ogni riga e preceduta dal suo numero ORIGINALE nel file. Per risparmiare token sono omessi righe vuote, import e indentazione, e i valori di className sono sostituiti da "…". Usa sempre i numeri di riga mostrati.';
