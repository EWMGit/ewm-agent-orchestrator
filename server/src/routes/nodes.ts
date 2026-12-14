import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getConfig } from '../config.js';
import { getPool } from '../db/pool.js';

export const nodeProxyRouter = Router();

/**
 * Proxy trasparente `/api/node-proxy/:nodeId/api/...` verso un altro server di agenti.
 * Permette di usare TUTTE le schermate della Dashboard su qualsiasi squadra/server
 * direttamente dentro agents.ecowastemanagement.it senza aprire link esterni.
 */
nodeProxyRouter.all(/^\/([0-9a-fA-F-]{36})(\/.*)$/, async (req, res) => {
  const nodeId = req.params[0];
  const subPath = req.params[1] || '/';

  if (subPath.startsWith('/api/commercial') && req.user?.role !== 'admin') {
    return res.sendStatus(403);
  }
  // Impedisce proxy ricorsivi o verso auth
  if (!subPath.startsWith('/api/') || subPath.startsWith('/api/node-proxy') || subPath.startsWith('/api/auth')) {
    res.status(400).json({ error: 'Percorso proxy non consentito' });
    return;
  }

  const db = getPool();
  const found = await db.query<RemoteNodeRow>('SELECT * FROM remote_nodes WHERE id = $1', [nodeId]);
  const node = found.rows[0];
  if (!node || !node.enabled) {
    res.status(404).json({ error: 'Server remoto non trovato o disattivato' });
    return;
  }

  const qsIndex = req.originalUrl.indexOf('?');
  const qs = qsIndex !== -1 ? req.originalUrl.slice(qsIndex) : '';
  const targetUrl = `${node.base_url}${subPath}${qs}`;

  const apiKey = decryptSecret(node.api_key_encrypted);
  const headers: Record<string, string> = {
    Accept: req.headers.accept || 'application/json',
  };
  if (subPath === '/api/commercial/office' && req.user?.role === 'admin') {
    headers['X-Ewm-Reviewer'] = req.user.uid;
    res.setHeader('Cache-Control', 'no-store');
  }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
  let body: string | undefined;
  if (hasBody && req.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(req.body);
  }

  try {
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(['/api/commercial/brief','/api/commercial/office'].includes(subPath) ? 95_000 : 30_000),
    });

    res.status(upstream.status);
    const ct = upstream.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);
    const cd = upstream.headers.get('content-disposition');
    if (cd) res.setHeader('Content-Disposition', cd);

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch (err) {
    res.status(502).json({
      error: `Server remoto "${node.name}" non raggiungibile: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

export const nodesRouter = Router();

function deriveKey(): Buffer {
  return crypto.createHash('sha256').update(getConfig().SESSION_SECRET).digest();
}

function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptSecret(blob: string): string {
  if (!blob || !blob.includes('.')) return '';
  const parts = blob.split('.');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const enc = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function normalizeBaseUrl(raw: string): string {
  const u = new URL(raw.trim());
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error('Usare solo URL https:// o http://');
  }
  return u.origin + u.pathname.replace(/\/+$/, '');
}

interface RemoteNodeRow {
  id: string;
  name: string;
  section: string;
  description: string;
  base_url: string;
  api_key_encrypted: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

async function fetchNodeSummary(node: RemoteNodeRow): Promise<{
  reachable: boolean;
  summary: unknown | null;
  error?: string;
}> {
  if (!node.enabled) return { reachable: false, summary: null, error: 'Nodo disattivato' };
  const apiKey = decryptSecret(node.api_key_encrypted);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(`${node.base_url}/api/external/summary`, {
      headers,
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      return { reachable: false, summary: null, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return { reachable: true, summary: data };
  } catch (err) {
    return {
      reachable: false,
      summary: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

nodesRouter.get('/', async (_req, res) => {
  const db = getPool();
  const rows = await db.query<RemoteNodeRow>(
    'SELECT * FROM remote_nodes ORDER BY created_at ASC'
  );

  const enriched = await Promise.all(
    rows.rows.map(async (n) => {
      const live = await fetchNodeSummary(n);
      return {
        id: n.id,
        name: n.name,
        section: n.section,
        description: n.description,
        base_url: n.base_url,
        has_api_key: Boolean(n.api_key_encrypted),
        enabled: n.enabled,
        created_at: n.created_at,
        live,
      };
    })
  );

  res.json({ nodes: enriched });
});

const createNodeSchema = z.object({
  name: z.string().min(2).max(120),
  section: z.string().min(2).max(60).default('general'),
  description: z.string().max(500).optional().default(''),
  base_url: z.string().url(),
  api_key: z.string().max(500).optional().default(''),
  enabled: z.boolean().optional().default(true),
});

nodesRouter.post('/', async (req, res) => {
  const parsed = createNodeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dati server non validi', details: parsed.error.flatten() });
    return;
  }

  let baseUrl: string;
  try {
    baseUrl = normalizeBaseUrl(parsed.data.base_url);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'URL non valido' });
    return;
  }

  const db = getPool();
  const encKey = encryptSecret(parsed.data.api_key.trim());
  const inserted = await db.query<RemoteNodeRow>(
    `
    INSERT INTO remote_nodes (name, section, description, base_url, api_key_encrypted, enabled)
    VALUES ($1, $2, $3, $4, $5, $6)
    RETURNING *
    `,
    [
      parsed.data.name.trim(),
      parsed.data.section.trim(),
      parsed.data.description.trim(),
      baseUrl,
      encKey,
      parsed.data.enabled,
    ]
  );

  const n = inserted.rows[0];
  res.status(201).json({
    node: {
      id: n.id,
      name: n.name,
      section: n.section,
      description: n.description,
      base_url: n.base_url,
      has_api_key: Boolean(n.api_key_encrypted),
      enabled: n.enabled,
      created_at: n.created_at,
    },
  });
});

const updateNodeSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  section: z.string().min(2).max(60).optional(),
  description: z.string().max(500).optional(),
  base_url: z.string().url().optional(),
  api_key: z.string().max(500).optional(),
  enabled: z.boolean().optional(),
});

nodesRouter.patch('/:id', async (req, res) => {
  const parsed = updateNodeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Aggiornamento server non valido', details: parsed.error.flatten() });
    return;
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  if (parsed.data.name !== undefined) {
    sets.push(`name = $${idx++}`);
    values.push(parsed.data.name.trim());
  }
  if (parsed.data.section !== undefined) {
    sets.push(`section = $${idx++}`);
    values.push(parsed.data.section.trim());
  }
  if (parsed.data.description !== undefined) {
    sets.push(`description = $${idx++}`);
    values.push(parsed.data.description.trim());
  }
  if (parsed.data.base_url !== undefined) {
    try {
      const normalized = normalizeBaseUrl(parsed.data.base_url);
      sets.push(`base_url = $${idx++}`);
      values.push(normalized);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'URL non valido' });
      return;
    }
  }
  if (parsed.data.api_key !== undefined && parsed.data.api_key.trim() !== '') {
    sets.push(`api_key_encrypted = $${idx++}`);
    values.push(encryptSecret(parsed.data.api_key.trim()));
  }
  if (parsed.data.enabled !== undefined) {
    sets.push(`enabled = $${idx++}`);
    values.push(parsed.data.enabled);
  }

  if (sets.length === 0) {
    res.status(400).json({ error: 'Nessun campo da aggiornare' });
    return;
  }

  values.push(req.params.id);
  const db = getPool();
  const updated = await db.query<RemoteNodeRow>(
    `UPDATE remote_nodes SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${idx} RETURNING *`,
    values
  );
  if (updated.rows.length === 0) {
    res.status(404).json({ error: 'Server non trovato' });
    return;
  }
  const n = updated.rows[0];
  res.json({
    node: {
      id: n.id,
      name: n.name,
      section: n.section,
      description: n.description,
      base_url: n.base_url,
      has_api_key: Boolean(n.api_key_encrypted),
      enabled: n.enabled,
      created_at: n.created_at,
    },
  });
});

nodesRouter.delete('/:id', async (req, res) => {
  const db = getPool();
  const del = await db.query('DELETE FROM remote_nodes WHERE id = $1 RETURNING id', [req.params.id]);
  if (del.rows.length === 0) {
    res.status(404).json({ error: 'Server non trovato' });
    return;
  }
  res.json({ ok: true });
});

const proxyActionSchema = z.object({
  action: z.enum(['pause', 'resume', 'replan', 'directive']),
  directive_text: z.string().min(4).max(1500).optional(),
});

nodesRouter.post('/:id/action', async (req, res) => {
  const parsed = proxyActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Azione non valida' });
    return;
  }

  const db = getPool();
  const found = await db.query<RemoteNodeRow>('SELECT * FROM remote_nodes WHERE id = $1', [req.params.id]);
  const node = found.rows[0];
  if (!node) {
    res.status(404).json({ error: 'Server non trovato' });
    return;
  }

  const apiKey = decryptSecret(node.api_key_encrypted);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let targetPath = '/api/external/control/pause';
  let body: Record<string, unknown> = {};
  if (parsed.data.action === 'resume') targetPath = '/api/external/control/resume';
  else if (parsed.data.action === 'replan') {
    targetPath = '/api/external/replan';
    body = { cancel_pending_queue: true };
  } else if (parsed.data.action === 'directive') {
    if (!parsed.data.directive_text) {
      res.status(400).json({ error: 'Testo direttiva mancante' });
      return;
    }
    targetPath = '/api/external/directives';
    body = { directive_text: parsed.data.directive_text, priority: 'high' };
  }

  try {
    const upstream = await fetch(`${node.base_url}${targetPath}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(502).json({ error: `Errore nodo remoto HTTP ${upstream.status}: ${text.slice(0, 200)}` });
      return;
    }
    res.json({ ok: true, response: JSON.parse(text || '{}') });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Nodo remoto irraggiungibile' });
  }
});
