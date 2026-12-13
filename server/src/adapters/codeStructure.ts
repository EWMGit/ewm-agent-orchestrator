/**
 * Struttura del codice via TypeScript Compiler API (solo parsing, zero esecuzione):
 * - chunking ai confini di funzioni/metodi/componenti, anche annidati;
 * - blocco (funzione/handler) che contiene una riga, per l'export verso l'AI di frontiera
 *   e per l'hash stabile usato dalla memoria dei falsi positivi.
 */
import crypto from 'node:crypto';
import ts from 'typescript';

export interface SourceSegment {
  startLine: number;
  endLine: number;
}

const TS_LIKE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/i;

export function isTsLike(relPath: string): boolean {
  return TS_LIKE.test(relPath);
}

function scriptKindFor(relPath: string): ts.ScriptKind {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(js|mjs|cjs)$/.test(lower)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function parse(content: string, relPath: string): ts.SourceFile | null {
  if (!isTsLike(relPath)) return null;
  try {
    return ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true, scriptKindFor(relPath));
  } catch {
    return null;
  }
}

function isBoundaryNode(node: ts.Node): boolean {
  return (
    ts.isStatement(node) ||
    ts.isClassElement(node) ||
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node) ||
    ts.isPropertyAssignment(node)
  );
}

/**
 * Inizio (1-based) dei nodi "spezzabili" con la loro profondita: 0 = top-level, 1 = membri di classe o
 * istruzioni dentro una funzione top-level, ecc. Si preferisce sempre il confine meno profondo.
 */
export function collectBoundaries(content: string, relPath: string): Map<number, number> {
  const out = new Map<number, number>();
  const sf = parse(content, relPath);
  if (!sf) return out;
  const visit = (node: ts.Node, depth: number) => {
    let childDepth = depth;
    if (isBoundaryNode(node)) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const prev = out.get(line);
      if (prev === undefined || depth < prev) out.set(line, depth);
      childDepth = depth + 1;
    }
    node.forEachChild((child) => visit(child, childDepth));
  };
  sf.forEachChild((child) => visit(child, 0));
  return out;
}

/**
 * Divide un file in segmenti di al massimo `maxLines` righe, tagliando sul confine AST meno profondo
 * disponibile nella seconda meta della finestra (top-level, poi membri/istruzioni annidate, poi JSX).
 * Solo se non esiste nessun confine si taglia a righe fisse.
 */
export function chunkSourceFile(content: string, relPath: string, maxLines = 320): SourceSegment[] {
  const total = content.split(/\r?\n/).length;
  if (total <= maxLines) return [{ startLine: 1, endLine: total }];

  const boundaries = collectBoundaries(content, relPath);
  const minLines = Math.floor(maxLines / 2);
  const segments: SourceSegment[] = [];
  let start = 1;
  while (start <= total) {
    const idealEnd = Math.min(total, start + maxLines - 1);
    let end = idealEnd;
    if (idealEnd < total) {
      let best: { line: number; depth: number } | null = null;
      for (const [line, depth] of boundaries) {
        if (line <= start + minLines || line > idealEnd + 1) continue;
        if (!best || depth < best.depth || (depth === best.depth && line > best.line)) {
          best = { line, depth };
        }
      }
      if (best) end = best.line - 1;
    }
    segments.push({ startLine: start, endLine: end });
    start = end + 1;
  }
  return segments;
}

export interface EnclosingBlock {
  /** Nome leggibile (es. "createUser", "router.post('/api/users')") */
  label: string;
  /** Termine da cercare per trovare i chiamanti: identificatore o path della rotta */
  searchTerm: string | null;
  searchIsIdentifier: boolean;
  startLine: number;
  endLine: number;
}

const GENERIC_NAMES = new Set([
  'default', 'handler', 'index', 'main', 'init', 'run', 'get', 'post', 'put', 'patch', 'delete',
  'then', 'catch', 'map', 'filter', 'reduce', 'foreach', 'render', 'component', 'app', 'data',
]);

function isFunctionLike(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node)
  );
}

function nameOf(node: ts.Node, sf: ts.SourceFile): { label: string; term: string | null; isIdent: boolean; rangeNode: ts.Node } | null {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) && node.name) {
    const n = node.name.getText(sf);
    return { label: n, term: n, isIdent: true, rangeNode: node };
  }
  if (ts.isConstructorDeclaration(node)) {
    const cls = node.parent;
    const n = ts.isClassLike(cls) && cls.name ? cls.name.getText(sf) : null;
    return n ? { label: `${n}.constructor`, term: n, isIdent: true, rangeNode: node } : null;
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
      const stmt = parent.parent?.parent;
      const n = parent.name.getText(sf);
      return { label: n, term: n, isIdent: true, rangeNode: stmt && ts.isVariableStatement(stmt) ? stmt : parent };
    }
    if (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) {
      const n = parent.name.getText(sf).replace(/^['"]|['"]$/g, '');
      return { label: n, term: n, isIdent: /^[A-Za-z_$][\w$]*$/.test(n), rangeNode: parent };
    }
    if (ts.isCallExpression(parent)) {
      // Handler di rotta: router.post('/api/x', ..., async (req, res) => {...})
      const callee = parent.expression.getText(sf);
      const firstArg = parent.arguments[0];
      if (firstArg && ts.isStringLiteralLike(firstArg) && firstArg.text.startsWith('/')) {
        const stmt = ts.isExpressionStatement(parent.parent) ? parent.parent : parent;
        return {
          label: `${callee}('${firstArg.text}')`,
          term: firstArg.text.split('/:')[0] || firstArg.text,
          isIdent: false,
          rangeNode: stmt,
        };
      }
    }
  }
  return null;
}

/**
 * Blocco che contiene `line`: la funzione piu interna (con il suo statement, es. `const x = () => {}`) e
 * il nome della funzione con nome piu vicina, da usare per cercare i chiamanti.
 */
export function findEnclosingBlock(content: string, relPath: string, line: number): EnclosingBlock | null {
  const sf = parse(content, relPath);
  if (!sf) return null;
  const pos = (() => {
    try {
      return sf.getPositionOfLineAndCharacter(Math.max(0, line - 1), 0);
    } catch {
      return -1;
    }
  })();
  if (pos < 0) return null;

  const chain: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (pos < node.getFullStart() || pos >= node.getEnd()) return;
    chain.push(node);
    node.forEachChild(visit);
  };
  sf.forEachChild(visit);

  const functions = chain.filter(isFunctionLike);
  if (functions.length === 0) return null;
  const innermost = functions[functions.length - 1];

  let named: ReturnType<typeof nameOf> = null;
  for (let i = functions.length - 1; i >= 0 && !named; i--) named = nameOf(functions[i], sf);

  const innerNamed = nameOf(innermost, sf);
  const rangeNode = innerNamed?.rangeNode ?? innermost;
  const lineOf = (p: number) => sf.getLineAndCharacterOfPosition(p).line + 1;

  const term = named?.term ?? null;
  const usableTerm =
    term && (named?.isIdent ? term.length >= 4 && !GENERIC_NAMES.has(term.toLowerCase()) : term.length >= 4)
      ? term
      : null;

  return {
    label: innerNamed?.label ?? named?.label ?? 'funzione anonima',
    searchTerm: usableTerm,
    searchIsIdentifier: Boolean(named?.isIdent),
    startLine: lineOf(rangeNode.getStart(sf)),
    endLine: lineOf(rangeNode.getEnd()),
  };
}

/** Hash del codice normalizzato (spazi collassati): stabile se il blocco si sposta di riga. */
export function hashCode(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}
