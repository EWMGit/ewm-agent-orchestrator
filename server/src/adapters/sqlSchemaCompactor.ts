import fs from 'node:fs/promises';
import path from 'node:path';

export interface CompiledPolicy {
  name: string;
  command: string; // ALL, SELECT, INSERT, UPDATE, DELETE
  roles: string;
  usingExpr: string;
  withCheckExpr: string;
  sourceFile: string;
}

export interface CompiledIndex {
  name: string;
  unique: boolean;
  definition: string;
  sourceFile: string;
}

export interface CompiledTable {
  name: string;
  columns: Map<string, string>;
  rlsEnabled: boolean;
  rlsForced: boolean;
  policies: Map<string, CompiledPolicy>;
  indexes: Map<string, CompiledIndex>;
  touchedByFiles: string[];
}

export interface CompiledFunction {
  name: string;
  securityDefiner: boolean;
  sourceFile: string;
}

export interface CompiledSqlSchema {
  migrationCount: number;
  tables: Map<string, CompiledTable>;
  functions: Map<string, CompiledFunction>;
  warnings: string[];
}

function normalizeIdent(raw: string): string {
  const cleaned = raw.trim().replace(/^"+|"+$/g, '').toLowerCase();
  const parts = cleaned.split('.');
  return parts[parts.length - 1].replace(/^"+|"+$/g, '');
}

function stripSqlComments(sql: string): string {
  // Rimuove commenti -- ... e /* ... */ preservando i newline
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, '');
}

/**
 * Divide un file SQL in statement top-level rispettando stringhe single-quote e dollar-quoting ($$...$$).
 */
function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let dollarTag: string | null = null;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];

    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) {
        current += dollarTag;
        i += dollarTag.length - 1;
        dollarTag = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (inSingleQuote) {
      current += ch;
      if (ch === "'" && sql[i + 1] === "'") {
        current += "'";
        i++;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      current += ch;
      continue;
    }

    if (ch === '$') {
      const tagMatch = sql.slice(i).match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)?\$/);
      if (tagMatch) {
        dollarTag = tagMatch[0];
        current += dollarTag;
        i += dollarTag.length - 1;
        continue;
      }
    }

    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

function ensureTable(tables: Map<string, CompiledTable>, rawName: string, file: string): CompiledTable {
  const name = normalizeIdent(rawName);
  let table = tables.get(name);
  if (!table) {
    table = {
      name,
      columns: new Map(),
      rlsEnabled: false,
      rlsForced: false,
      policies: new Map(),
      indexes: new Map(),
      touchedByFiles: [],
    };
    tables.set(name, table);
  }
  if (!table.touchedByFiles.includes(file)) {
    table.touchedByFiles.push(file);
  }
  return table;
}

function parseCreateTableColumns(body: string, table: CompiledTable): void {
  // Split top-level virgole nel corpo CREATE TABLE (...)
  const parts: string[] = [];
  let buf = '';
  let depth = 0;
  let inQuote = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'" && body[i - 1] !== '\\') inQuote = !inQuote;
    if (!inQuote) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(buf.trim());
        buf = '';
        continue;
      }
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());

  const constraintPrefix = /^(constraint|primary\s+key|foreign\s+key|unique|check|exclude)\b/i;
  for (const part of parts) {
    if (!part || constraintPrefix.test(part)) continue;
    const colMatch = part.match(/^("?[a-zA-Z_][a-zA-Z0-9_]*"?)\s+(.+)$/s);
    if (colMatch) {
      const colName = normalizeIdent(colMatch[1]);
      const colDef = colMatch[2].replace(/\s+/g, ' ').trim().slice(0, 100);
      table.columns.set(colName, colDef);
    }
  }
}

/**
 * Compila in ordine cronologico tutte le migration SQL (es. le 337 di piattaforma-EWM)
 * ricostruendo lo stato EFFETTIVO attuale di tabelle, colonne, indici, RLS e policy.
 */
export async function compileSqlMigrations(migrationsDir: string): Promise<CompiledSqlSchema> {
  const tables = new Map<string, CompiledTable>();
  const functions = new Map<string, CompiledFunction>();

  let files: string[] = [];
  try {
    const entries = await fs.readdir(migrationsDir);
    files = entries.filter((f) => f.endsWith('.sql')).sort();
  } catch {
    return { migrationCount: 0, tables, functions, warnings: [] };
  }

  for (const file of files) {
    const raw = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    const clean = stripSqlComments(raw);
    const statements = splitSqlStatements(clean);

    for (const stmt of statements) {
      const compact = stmt.replace(/\s+/g, ' ').trim();

      // 1. CREATE TABLE
      const createTableMatch = stmt.match(
        /^CREATE\s+(?:UNLOGGED\s+|TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."]+)\s*\(([\s\S]+)\)/i
      );
      if (createTableMatch) {
        const tbl = ensureTable(tables, createTableMatch[1], file);
        parseCreateTableColumns(createTableMatch[2], tbl);
        continue;
      }

      // 2. DROP TABLE
      const dropTableMatch = compact.match(
        /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-zA-Z0-9_."]+)/i
      );
      if (dropTableMatch) {
        tables.delete(normalizeIdent(dropTableMatch[1]));
        continue;
      }

      // 3. ALTER TABLE (RLS, ADD/DROP COLUMN)
      const alterTableMatch = compact.match(
        /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([a-zA-Z0-9_."]+)\s+(.+)$/i
      );
      if (alterTableMatch) {
        const tbl = ensureTable(tables, alterTableMatch[1], file);
        const action = alterTableMatch[2];

        if (/ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(action)) {
          tbl.rlsEnabled = true;
        }
        if (/DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(action)) {
          tbl.rlsEnabled = false;
        }
        if (/FORCE\s+ROW\s+LEVEL\s+SECURITY/i.test(action)) {
          tbl.rlsForced = true;
        }

        const addColRegex = /ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?("?[a-zA-Z_][a-zA-Z0-9_]*"?)\s+([^,]+)/gi;
        for (const m of action.matchAll(addColRegex)) {
          const colName = normalizeIdent(m[1]);
          if (colName !== 'constraint') {
            tbl.columns.set(colName, m[2].trim().slice(0, 100));
          }
        }

        const dropColRegex = /DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?("?[a-zA-Z_][a-zA-Z0-9_]*"?)/gi;
        for (const m of action.matchAll(dropColRegex)) {
          const colName = normalizeIdent(m[1]);
          if (colName !== 'constraint') {
            tbl.columns.delete(colName);
          }
        }
        continue;
      }

      // 4. CREATE POLICY
      const createPolicyMatch = compact.match(
        /^CREATE\s+POLICY\s+"?([^"]+)"?\s+ON\s+([a-zA-Z0-9_."]+)\s*(.*)$/i
      );
      if (createPolicyMatch) {
        const policyName = createPolicyMatch[1].trim();
        const tbl = ensureTable(tables, createPolicyMatch[2], file);
        const rest = createPolicyMatch[3] ?? '';
        const forMatch = rest.match(/\bFOR\s+(ALL|SELECT|INSERT|UPDATE|DELETE)\b/i);
        const toMatch = rest.match(/\bTO\s+([a-zA-Z0-9_,\s]+?)(?=\s+USING|\s+WITH\s+CHECK|$)/i);
        const usingMatch = rest.match(/\bUSING\s*\(([\s\S]+?)\)(?=\s+WITH\s+CHECK|$)/i);
        const checkMatch = rest.match(/\bWITH\s+CHECK\s*\(([\s\S]+?)\)$/i);

        tbl.policies.set(policyName.toLowerCase(), {
          name: policyName,
          command: (forMatch?.[1] ?? 'ALL').toUpperCase(),
          roles: (toMatch?.[1] ?? 'public').trim(),
          usingExpr: (usingMatch?.[1] ?? '').trim().slice(0, 260),
          withCheckExpr: (checkMatch?.[1] ?? '').trim().slice(0, 260),
          sourceFile: file,
        });
        continue;
      }

      // 5. DROP POLICY
      const dropPolicyMatch = compact.match(
        /^DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?"?([^"]+)"?\s+ON\s+([a-zA-Z0-9_."]+)/i
      );
      if (dropPolicyMatch) {
        const tbl = tables.get(normalizeIdent(dropPolicyMatch[2]));
        if (tbl) {
          tbl.policies.delete(dropPolicyMatch[1].trim().toLowerCase());
        }
        continue;
      }

      // 6. CREATE INDEX
      const createIdxMatch = compact.match(
        /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."]+)\s+ON\s+(?:ONLY\s+)?([a-zA-Z0-9_."]+)\s*(.+)$/i
      );
      if (createIdxMatch) {
        const idxName = normalizeIdent(createIdxMatch[2]);
        const tbl = ensureTable(tables, createIdxMatch[3], file);
        tbl.indexes.set(idxName, {
          name: idxName,
          unique: Boolean(createIdxMatch[1]),
          definition: createIdxMatch[4].trim().slice(0, 180),
          sourceFile: file,
        });
        continue;
      }

      // 7. DROP INDEX
      const dropIdxMatch = compact.match(
        /^DROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?([a-zA-Z0-9_."]+)/i
      );
      if (dropIdxMatch) {
        const idxName = normalizeIdent(dropIdxMatch[1]);
        for (const tbl of tables.values()) {
          tbl.indexes.delete(idxName);
        }
        continue;
      }

      // 8. CREATE FUNCTION
      const fnMatch = compact.match(
        /^CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-zA-Z0-9_."]+)\s*\(/i
      );
      if (fnMatch) {
        const fnName = normalizeIdent(fnMatch[1]);
        functions.set(fnName, {
          name: fnName,
          securityDefiner: /\bSECURITY\s+DEFINER\b/i.test(compact),
          sourceFile: file,
        });
      }
    }
  }

  // Genera avvisi deterministici sullo stato finale (es. tabelle senza RLS o policy permissive)
  const warnings: string[] = [];
  for (const tbl of tables.values()) {
    if (!tbl.rlsEnabled) {
      warnings.push(`Tabella "${tbl.name}" ha RLS DISABILITATA nello stato finale delle migration.`);
    } else if (tbl.policies.size === 0) {
      warnings.push(`Tabella "${tbl.name}" ha RLS abilitata ma 0 policy definite (accesso bloccato a non-service-role).`);
    } else {
      for (const pol of tbl.policies.values()) {
        if (/^\s*true\s*$/i.test(pol.usingExpr) && pol.command !== 'SELECT') {
          warnings.push(
            `Tabella "${tbl.name}" policy "${pol.name}" (${pol.command}, TO ${pol.roles}) usa USING (true) [da ${pol.sourceFile}].`
          );
        }
      }
    }
  }

  return { migrationCount: files.length, tables, functions, warnings };
}

export function formatTableSchemaSummary(schema: CompiledSqlSchema, tableName: string): string {
  const key = normalizeIdent(tableName);
  const tbl = schema.tables.get(key);
  if (!tbl) {
    const similar = Array.from(schema.tables.keys())
      .filter((k) => k.includes(key) || key.includes(k))
      .slice(0, 8);
    return `Tabella "${tableName}" non trovata nelle ${schema.migrationCount} migration compilate.${
      similar.length > 0 ? ` Tabelle simili: ${similar.join(', ')}` : ''
    }`;
  }

  const lines: string[] = [
    `### Tabella \`${tbl.name}\` (stato compilato da ${schema.migrationCount} migration; toccata da ${tbl.touchedByFiles.length} file, ultimo: ${tbl.touchedByFiles[tbl.touchedByFiles.length - 1] ?? 'n/a'})`,
    `- **RLS:** ${tbl.rlsEnabled ? 'ENABLED' : 'DISABLED'}${tbl.rlsForced ? ' (FORCED)' : ''}`,
    `- **Colonne (${tbl.columns.size}):** ${Array.from(tbl.columns.entries())
      .map(([c, d]) => `${c} (${d.split(' ').slice(0, 2).join(' ')})`)
      .join(', ')}`,
  ];

  if (tbl.indexes.size > 0) {
    lines.push(`- **Indici attivi (${tbl.indexes.size}):**`);
    for (const idx of tbl.indexes.values()) {
      lines.push(`  - ${idx.unique ? 'UNIQUE ' : ''}${idx.name}: ${idx.definition}`);
    }
  } else {
    lines.push('- **Indici espliciti:** nessuno (oltre a eventuale PK inline)');
  }

  if (tbl.policies.size > 0) {
    lines.push(`- **Policy RLS attive (${tbl.policies.size}):**`);
    for (const pol of tbl.policies.values()) {
      lines.push(
        `  - "${pol.name}" FOR ${pol.command} TO ${pol.roles} | USING(${pol.usingExpr || '-'}) | CHECK(${pol.withCheckExpr || '-'}) [${pol.sourceFile}]`
      );
    }
  } else {
    lines.push('- **Policy RLS attive:** 0');
  }

  return lines.join('\n');
}
