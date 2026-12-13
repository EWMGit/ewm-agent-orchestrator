import { Router } from 'express';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { gitCodebaseAdapter } from '../adapters/gitCodebaseAdapter.js';
import { buildFrontierContext, type FrontierContext } from '../orchestrator/codeContext.js';
import type { Mission } from '../types.js';

/** Finding (i piu gravi) arricchiti con funzione intera e chiamanti: ogni arricchimento e una ricerca rg. */
export const MAX_EXPORT_CONTEXT_FINDINGS = 80;

/**
 * Pacchetto auto-contenuto per l'AI di frontiera: funzione intera che contiene il finding e file che la
 * chiamano (blast radius), cosi chi scrive la fix sa se puo cambiare firma o deve restare compatibile.
 */
async function attachFrontierContext(
  rows: Array<Record<string, any>>
): Promise<Map<string, FrontierContext>> {
  const out = new Map<string, FrontierContext>();
  const db = getPool();
  const missionIds = Array.from(new Set(rows.map((r) => r.mission_id).filter(Boolean)));
  if (missionIds.length === 0) return out;
  const missionsRes = await db.query<Mission>('SELECT * FROM missions WHERE id = ANY($1::uuid[])', [missionIds]);
  const rootByMission = new Map(
    missionsRes.rows
      .filter((m) => m.adapter_type === gitCodebaseAdapter.type)
      .map((m) => [m.id, gitCodebaseAdapter.getWorkspaceRoot(m)])
  );
  let enriched = 0;
  for (const r of rows) {
    if (enriched >= MAX_EXPORT_CONTEXT_FINDINGS) break;
    const ev = r.evidence_json ?? {};
    const root = rootByMission.get(r.mission_id);
    if (!root || ev.kind !== 'code' || !ev.file_path || !ev.line_start) continue;
    enriched++;
    try {
      const ctx = await buildFrontierContext(root, String(ev.file_path), Number(ev.line_start), Number(ev.line_end ?? ev.line_start));
      if (ctx) out.set(r.id, ctx);
    } catch {
      // l'export non deve fallire per un file illeggibile
    }
  }
  return out;
}

export const findingsRouter = Router();

findingsRouter.get('/export', async (req, res) => {
  const db = getPool();
  const format =
    req.query.format === 'json' || req.query.format === 'csv' || req.query.format === 'markdown'
      ? req.query.format
      : 'markdown';

  const conditions: string[] = [];
  const params: unknown[] = [];

  const addFilter = (sql: string, val: unknown) => {
    params.push(val);
    conditions.push(sql.replace('?', `$${params.length}`));
  };

  // Default: esporta tutti i bug VERIFICATI (a meno che non sia richiesto esplicitamente altro)
  const verifierStatus =
    typeof req.query.verifier_status === 'string' && req.query.verifier_status
      ? req.query.verifier_status
      : 'verified';
  const triageStatus =
    typeof req.query.triage_status === 'string' && req.query.triage_status
      ? req.query.triage_status
      : 'all';

  if (verifierStatus !== 'all') {
    addFilter('f.verifier_status = ?', verifierStatus);
  }
  if (typeof req.query.mission_id === 'string' && req.query.mission_id) {
    addFilter('f.mission_id = ?', req.query.mission_id);
  }
  if (triageStatus !== 'all') {
    addFilter('f.triage_status = ?', triageStatus);
  } else if (verifierStatus === 'verified') {
    // I finding gia risolti vengono esclusi dall'export dei verificati aperti
    conditions.push(`f.triage_status <> 'resolved'`);
  }
  if (typeof req.query.severity === 'string' && req.query.severity !== 'all') {
    addFilter('f.severity = ?', req.query.severity);
  }
  if (typeof req.query.category === 'string' && req.query.category !== 'all') {
    addFilter('f.category = ?', req.query.category);
  }
  if (typeof req.query.q === 'string' && req.query.q.trim()) {
    params.push(`%${req.query.q.trim()}%`);
    const idx = params.length;
    conditions.push(`(f.title ILIKE $${idx} OR f.description ILIKE $${idx} OR f.target_ref ILIKE $${idx})`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rowsRes = await db.query(
    `
    SELECT f.*, a.name AS agent_name, m.name AS mission_name
    FROM findings f
    LEFT JOIN agents a ON a.id = f.agent_id
    LEFT JOIN missions m ON m.id = f.mission_id
    ${where}
    ORDER BY
      CASE f.severity
        WHEN 'critical' THEN 1
        WHEN 'high' THEN 2
        WHEN 'medium' THEN 3
        WHEN 'low' THEN 4
        ELSE 5
      END,
      f.last_seen_at DESC
    LIMIT 5000
    `,
    params
  );

  const rows = rowsRes.rows;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const withContext = format !== 'csv' && req.query.context !== '0';
  const contextById = withContext ? await attachFrontierContext(rows) : new Map<string, FrontierContext>();

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ewm-bug-verificati-${dateStamp}.json"`
    );
    res.send(
      JSON.stringify(
        {
          exported_at: new Date().toISOString(),
          verifier_status: verifierStatus,
          total: rows.length,
          findings: rows.map((r) => {
            const ctx = contextById.get(r.id);
            return ctx
              ? {
                  ...r,
                  code_context: {
                    function: ctx.label,
                    function_lines: [ctx.blockStartLine, ctx.blockEndLine],
                    shown_lines: [ctx.startLine, ctx.endLine],
                    clipped: ctx.clipped,
                    code: ctx.code,
                    callers_search_term: ctx.searchTerm,
                    callers: ctx.callers,
                    callers_truncated: ctx.callersTruncated,
                  },
                }
              : r;
          }),
        },
        null,
        2
      )
    );
    return;
  }

  if (format === 'csv') {
    const csvEscape = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const headers = [
      'id',
      'severity',
      'category',
      'agent_name',
      'verifier_status',
      'confidence',
      'triage_status',
      'title',
      'target_ref',
      'description',
      'suggested_fix',
      'verifier_notes',
      'occurrences_count',
      'first_seen_at',
      'last_seen_at',
    ];
    const lines = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(',')),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ewm-bug-verificati-${dateStamp}.csv"`
    );
    res.send('\uFEFF' + lines.join('\n'));
    return;
  }

  // Default: Markdown strutturato pronto per review o AI
  const mdLines: string[] = [
    `# Export Bug Verificati — EWM Agent Orchestrator`,
    ``,
    `- **Data export:** ${new Date().toISOString()}`,
    `- **Filtro verificatore:** \`${verifierStatus}\``,
    `- **Totale finding:** ${rows.length}`,
    contextById.size > 0
      ? `- **Contesto codice:** funzione intera e chiamanti allegati per ${contextById.size} finding (i piu gravi, max ${MAX_EXPORT_CONTEXT_FINDINGS})`
      : `- **Contesto codice:** non disponibile (workspace non accessibile o nessun finding su codice)`,
    ``,
    `---`,
    ``,
  ];

  rows.forEach((f, i) => {
    mdLines.push(
      `## ${i + 1}. [${String(f.severity).toUpperCase()}] ${f.title}`,
      ``,
      `- **Agente / Categoria:** ${f.agent_name ?? f.category} (\`${f.category}\`)`,
      `- **Target:** \`${f.target_ref || '-'}\``,
      `- **Verificatore:** \`${f.verifier_status}\` (confidenza ${f.confidence}%) | **Triage:** \`${f.triage_status}\` | **Occorrenze:** ${f.occurrences_count}`,
      ``,
      `### Descrizione`,
      String(f.description || ''),
      ``
    );
    if (f.evidence_json?.snippet) {
      mdLines.push(
        `### Evidenza (\`${f.evidence_json.file_path ?? f.target_ref ?? ''}\`)`,
        '```',
        String(f.evidence_json.snippet),
        '```',
        ``
      );
    }
    const ctx = contextById.get(f.id);
    if (ctx) {
      const fence = ctx.code.includes('```') ? '~~~~' : '```';
      mdLines.push(
        `### Codice completo: \`${ctx.label}\` (\`${f.evidence_json?.file_path ?? ''}\` L${ctx.blockStartLine}-L${ctx.blockEndLine})`,
        ctx.clipped
          ? `_Funzione lunga: mostrate le righe L${ctx.startLine}-L${ctx.endLine} attorno al finding._`
          : '',
        fence,
        ctx.code,
        fence,
        ``,
        `### Chiamanti (blast radius)`,
        ctx.searchTerm
          ? ctx.callers.length > 0
            ? `Riferimenti a \`${ctx.searchTerm}\` nel repository${ctx.callersTruncated ? ' (primi risultati)' : ''}: se cambi firma o tipo di ritorno, aggiorna anche questi punti o mantieni la retrocompatibilita.`
            : `Nessun altro riferimento a \`${ctx.searchTerm}\` trovato nel repository.`
          : `Funzione anonima: chiamanti non ricercabili automaticamente.`,
        ...ctx.callers.map((c) => `- \`${c.file}:${c.line}\` — \`${c.text.replace(/`/g, "'")}\``),
        ``
      );
    }
    if (f.suggested_fix) {
      mdLines.push(`### Soluzione proposta`, String(f.suggested_fix), ``);
    }
    if (f.verifier_notes) {
      mdLines.push(`### Note Verificatore`, String(f.verifier_notes), ``);
    }
    mdLines.push(`---`, ``);
  });

  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="ewm-bug-verificati-${dateStamp}.md"`
  );
  res.send(mdLines.join('\n'));
});

findingsRouter.get('/', async (req, res) => {
  const db = getPool();
  const conditions: string[] = [];
  const params: unknown[] = [];

  const addFilter = (sql: string, val: unknown) => {
    params.push(val);
    conditions.push(sql.replace('?', `$${params.length}`));
  };

  const verifierQuery =
    typeof req.query.verifier_status === 'string' ? req.query.verifier_status : 'all';
  const triageQuery =
    typeof req.query.triage_status === 'string' ? req.query.triage_status : 'all';

  if (typeof req.query.mission_id === 'string' && req.query.mission_id) {
    addFilter('f.mission_id = ?', req.query.mission_id);
  }
  if (verifierQuery !== 'all') {
    addFilter('f.verifier_status = ?', verifierQuery);
  }
  if (triageQuery !== 'all') {
    addFilter('f.triage_status = ?', triageQuery);
  } else if (verifierQuery === 'verified') {
    // Nella vista "Verificati" i finding gia marcati come risolti vengono nascosti (restano visibili scegliendo Triage: Risolto o Verificatore: Tutti)
    conditions.push(`f.triage_status <> 'resolved'`);
  }
  if (typeof req.query.severity === 'string' && req.query.severity !== 'all') {
    addFilter('f.severity = ?', req.query.severity);
  }
  if (typeof req.query.category === 'string' && req.query.category !== 'all') {
    addFilter('f.category = ?', req.query.category);
  }
  if (typeof req.query.q === 'string' && req.query.q.trim()) {
    addFilter('(f.title ILIKE ? OR f.description ILIKE ? OR f.target_ref ILIKE ?)', `%${req.query.q.trim()}%`);
    // Fix: il placeholder singolo sopra va ripetuto con lo stesso indice
    const idx = params.length;
    conditions[conditions.length - 1] = `(f.title ILIKE $${idx} OR f.description ILIKE $${idx} OR f.target_ref ILIKE $${idx})`;
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100) || 100));

  const [rowsRes, statsRes] = await Promise.all([
    db.query(
      `
      SELECT f.*, a.name AS agent_name, m.name AS mission_name
      FROM findings f
      LEFT JOIN agents a ON a.id = f.agent_id
      LEFT JOIN missions m ON m.id = f.mission_id
      ${where}
      ORDER BY
        CASE f.severity
          WHEN 'critical' THEN 1
          WHEN 'high' THEN 2
          WHEN 'medium' THEN 3
          WHEN 'low' THEN 4
          ELSE 5
        END,
        f.last_seen_at DESC
      LIMIT ${limit}
      `,
      params
    ),
    db.query(
      `
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE verifier_status = 'verified' AND triage_status <> 'resolved')::int AS verified,
        COUNT(*) FILTER (WHERE verifier_status = 'pending')::int AS pending,
        COUNT(*) FILTER (WHERE verifier_status = 'rejected')::int AS rejected,
        COUNT(*) FILTER (WHERE verifier_status = 'verified' AND severity = 'critical' AND triage_status IN ('new', 'confirmed'))::int AS open_critical,
        COUNT(*) FILTER (WHERE verifier_status = 'verified' AND severity = 'high' AND triage_status IN ('new', 'confirmed'))::int AS open_high,
        COUNT(*) FILTER (WHERE triage_status = 'confirmed')::int AS confirmed,
        COUNT(*) FILTER (WHERE triage_status = 'false_positive')::int AS false_positive,
        COUNT(*) FILTER (WHERE triage_status = 'resolved')::int AS resolved
      FROM findings
      `
    ),
  ]);

  res.json({
    findings: rowsRes.rows,
    stats: statsRes.rows[0],
  });
});

const triageSchema = z.object({
  triage_status: z.enum(['new', 'confirmed', 'false_positive', 'resolved', 'ignored']),
  verifier_notes: z.string().max(1500).optional(),
});

findingsRouter.patch('/:id/triage', async (req, res) => {
  const parsed = triageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Stato triage non valido' });
    return;
  }

  const db = getPool();
  const result = await db.query(
    `
    UPDATE findings
    SET triage_status = $1,
        verifier_notes = COALESCE($2, verifier_notes),
        updated_at = NOW()
    WHERE id = $3
    RETURNING *
    `,
    [parsed.data.triage_status, parsed.data.verifier_notes ?? null, req.params.id]
  );

  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Finding non trovato' });
    return;
  }
  res.json({ finding: result.rows[0] });
});

findingsRouter.delete('/:id', async (req, res) => {
  const db = getPool();
  const result = await db.query('DELETE FROM findings WHERE id = $1 RETURNING id', [req.params.id]);
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Finding non trovato' });
    return;
  }
  res.json({ ok: true });
});
