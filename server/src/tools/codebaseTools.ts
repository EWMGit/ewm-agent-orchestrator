import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  compressLinesForAudit,
  defaultCompressOptions,
  formatRawNumberedLines,
} from '../adapters/codeCompressor.js';
import { formatTableSchemaSummary } from '../adapters/sqlSchemaCompactor.js';
import { safeResolveInsideReal } from '../security/guards.js';
import { toolRegistry } from './registry.js';

const execFileAsync = promisify(execFile);

export function registerCodebaseTools(): void {
  toolRegistry.register({
    name: 'list_files',
    description: 'Elenca file e cartelle in sola lettura dentro un percorso del repository (max 80 voci).',
    category: 'codebase',
    definition: {
      type: 'function',
      function: {
        name: 'list_files',
        description: 'Elenca file e directory in una cartella del repository in sola lettura.',
        parameters: {
          type: 'object',
          properties: {
            dir: { type: 'string', description: 'Percorso relativo dalla root del repo (es. "server/src/modules")' },
          },
          required: ['dir'],
        },
      },
    },
    async execute(args, ctx) {
      const dir = String(args.dir ?? '.');
      const fullDir = await safeResolveInsideReal(ctx.workspaceRoot, dir);
      const entries = await fs.readdir(fullDir, { withFileTypes: true });
      const filtered = entries
        .filter((e) => !e.isSymbolicLink() && !['.git', 'node_modules', 'dist'].includes(e.name))
        .slice(0, 80)
        .map((e) => `${e.isDirectory() ? '[DIR] ' : ''}${e.name}`);
      return filtered.length > 0 ? filtered.join('\n') : '(cartella vuota)';
    },
  });

  toolRegistry.register({
    name: 'read_lines',
    description: 'Legge un intervallo preciso di righe numerate di un file del repository (max 200 righe).',
    category: 'codebase',
    definition: {
      type: 'function',
      function: {
        name: 'read_lines',
        description: 'Legge righe numerate da un file in sola lettura (max 200 righe per chiamata).',
        parameters: {
          type: 'object',
          properties: {
            file_path: { type: 'string', description: 'Percorso relativo del file (es. "server/src/index.ts")' },
            start_line: { type: 'number', description: 'Riga iniziale (1-based)' },
            end_line: { type: 'number', description: 'Riga finale inclusa (max start_line + 199)' },
            raw: {
              type: 'boolean',
              description: 'Opzionale: true per il testo originale integrale (con import, righe vuote e className). Default false (compresso).',
            },
          },
          required: ['file_path', 'start_line', 'end_line'],
        },
      },
    },
    async execute(args, ctx) {
      const filePath = String(args.file_path ?? '');
      const fullPath = await safeResolveInsideReal(ctx.workspaceRoot, filePath);
      const start = Math.max(1, Number(args.start_line ?? 1) || 1);
      const requestedEnd = Number(args.end_line ?? start + 120) || start + 120;
      const end = Math.min(start + 199, Math.max(start, requestedEnd));

      const content = await fs.readFile(fullPath, 'utf8');
      const lines = content.split(/\r?\n/);
      const slice = lines.slice(start - 1, end);
      if (slice.length === 0) {
        return `File ${filePath} ha solo ${lines.length} righe.`;
      }
      const header = `FILE ${filePath} (L${start}-L${Math.min(end, lines.length)} / ${lines.length})`;
      const wantRaw = args.raw === true || args.raw === 'true' || ctx.mission.config_json?.compress_code === false;
      if (wantRaw) {
        return `${header}:\n${formatRawNumberedLines(slice, start)}`;
      }
      // Stessa compressione del Context Pack (numeri di riga originali): meno token per ogni tool call
      const compressed = compressLinesForAudit(slice, start, defaultCompressOptions(filePath));
      return `${header} [compresso: ${compressed.omittedLines} righe vuote/import omesse, className abbreviati]:\n${compressed.text}`;
    },
  });

  toolRegistry.register({
    name: 'search_code',
    description: 'Cerca una stringa esatta nel repository tramite ripgrep in sola lettura (max 40 match).',
    category: 'codebase',
    definition: {
      type: 'function',
      function: {
        name: 'search_code',
        description: 'Cerca un simbolo, middleware, endpoint o testo nella codebase (sola lettura).',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Testo o nome simbolo da cercare (esatto, case-insensitive)' },
            subpath: { type: 'string', description: 'Cartella opzionale in cui restringere la ricerca (es. "server/src")' },
          },
          required: ['query'],
        },
      },
    },
    async execute(args, ctx) {
      const query = String(args.query ?? '').trim();
      if (!query || query.length < 2) return 'Query troppo corta.';
      const targetDir = args.subpath
        ? await safeResolveInsideReal(ctx.workspaceRoot, String(args.subpath))
        : await safeResolveInsideReal(ctx.workspaceRoot, '.');

      try {
        const { stdout } = await execFileAsync(
          'rg',
          [
            '--no-follow',
            '--fixed-strings',
            '--ignore-case',
            '--line-number',
            '--no-heading',
            '--max-count',
            '4',
            '--glob',
            '!node_modules/**',
            '--glob',
            '!dist/**',
            '--glob',
            '!.git/**',
            '--glob',
            '!package-lock.json',
            '--',
            query,
            targetDir,
          ],
          { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
        );
        const relLines = stdout
          .trim()
          .split(/\r?\n/)
          .slice(0, 40)
          .map((line) => line.replace(ctx.workspaceRoot + path.sep, ''));
        return relLines.length > 0 ? relLines.join('\n') : 'Nessun risultato trovato.';
      } catch (err: unknown) {
        const code = (err as { code?: number | string }).code;
        if (code === 1) return 'Nessun risultato trovato.';
        return `Ricerca non riuscita (${String(code ?? err)}).`;
      }
    },
  });

  toolRegistry.register({
    name: 'get_table_schema',
    description: 'Restituisce lo stato SQL/RLS/Indici EFFETTIVO attuale di una tabella compilato da tutte le migration.',
    category: 'codebase',
    definition: {
      type: 'function',
      function: {
        name: 'get_table_schema',
        description: 'Ottiene colonne, indici e policy RLS effettive attuali di una tabella DB compilate da tutte le migration SQL.',
        parameters: {
          type: 'object',
          properties: {
            table_name: { type: 'string', description: 'Nome della tabella PostgreSQL/Supabase (es. "citizen_tickets")' },
          },
          required: ['table_name'],
        },
      },
    },
    async execute(args, ctx) {
      if (!ctx.compiledSchema) {
        return 'Nessuna migration SQL trovata in questa missione.';
      }
      const tableName = String(args.table_name ?? '').trim();
      if (!tableName) return 'Specificare table_name.';
      return formatTableSchemaSummary(ctx.compiledSchema, tableName);
    },
  });
}
