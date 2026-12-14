import {nodeTools,nodeCall} from '../mcp/nodeOffice.js';
import crypto from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import { verifyPassword } from '../auth/session.js';
import { getConfig } from '../config.js';
import { getPool } from '../db/pool.js';
import { orchestratorEngine } from '../orchestrator/engine.js';

export const mcpVersion = '1.4.1';
export const mcpRouter = Router();

// Supporta form urlencoded per /oauth/authorize e /oauth/token
mcpRouter.use(['/oauth/authorize', '/oauth/token'], express.urlencoded({ extended: false }));

interface AuthCodeRecord {
  uid: string;
  email: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  expiresAt: number;
}

const authCodes = new Map<string, AuthCodeRecord>();

function getPublicOrigin(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.headers.host || 'agents.ecowastemanagement.it';
  return `${proto}://${host}`;
}

function hmacSign(data: string): string {
  return crypto.createHmac('sha256', getConfig().SESSION_SECRET).update(data).digest('base64url');
}

function createSignedToken(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${hmacSign(encoded)}`;
}

function verifySignedToken(token: string): Record<string, unknown> | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = hmacSign(encoded);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof parsed.exp === 'number' && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isAllowedRedirectUri(uri: string): boolean {
  try {
    const u = new URL(uri);
    const h = u.hostname.toLowerCase();
    if (u.protocol === 'https:' && (h === 'chatgpt.com' || h.endsWith('.chatgpt.com') || h === 'chat.openai.com' || h === 'claude.ai' || h.endsWith('.claude.ai'))) {
      return true;
    }
    if (u.protocol === 'http:' && (h === 'localhost' || h === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function verifyMcpBearer(req: Request): boolean {
  const auth = req.headers.authorization ?? '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() ?? '';
  if (!token) return false;

  // 1. Accetta OAuth access_token firmato da /oauth/token
  const oauthPayload = verifySignedToken(token);
  if (oauthPayload && oauthPayload.typ === 'mcp_access') return true;

  // 2. Accetta anche EXTERNAL_API_KEY statica (utile per client MCP che supportano Bearer)
  const staticKey = getConfig().EXTERNAL_API_KEY.trim();
  if (staticKey.length >= 16) {
    const a = Buffer.from(token);
    const b = Buffer.from(staticKey);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

// === 1. RFC 9728 Protected Resource Metadata ===
mcpRouter.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], (req, res) => {
  const origin = getPublicOrigin(req);
  res.json({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: ['read', 'write'],
  });
});

// === 2. RFC 8414 Authorization Server Metadata ===
mcpRouter.get('/.well-known/oauth-authorization-server', (req, res) => {
  const origin = getPublicOrigin(req);
  res.json({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['read', 'write'],
  });
});

// === 3. RFC 7591 Dynamic Client Registration (DCR) ===
mcpRouter.post('/oauth/register', (req, res) => {
  const redirectUris = Array.isArray(req.body?.redirect_uris) ? (req.body.redirect_uris as string[]) : [];
  if (redirectUris.length === 0 || !redirectUris.every((u) => typeof u === 'string' && isAllowedRedirectUri(u))) {
    res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris non consentiti' });
    return;
  }
  const clientName = typeof req.body?.client_name === 'string' ? req.body.client_name.slice(0, 80) : 'ChatGPT MCP Client';
  const clientId = `mcp_${crypto.randomBytes(12).toString('hex')}`;
  res.status(201).json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  });
});

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderAuthorizeHtml(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope: string;
  error?: string;
}): string {
  return `<!doctype html>
<html lang="it">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Autorizza Plugin MCP — EWM Agent Orchestrator</title>
  <style>
    body { margin:0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:#090d16; color:#f1f5f9; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:16px; }
    .card { width:100%; max-width:420px; background:#111827; border:1px solid #1f2937; border-radius:16px; padding:28px; box-shadow:0 20px 50px rgba(0,0,0,.5); }
    h1 { margin:0 0 6px; font-size:20px; }
    p { margin:0 0 18px; font-size:13px; color:#94a3b8; line-height:1.5; }
    label { display:block; font-size:12px; color:#cbd5e1; margin:12px 0 6px; }
    input[type=email], input[type=password] { width:100%; box-sizing:border-box; padding:10px 12px; border-radius:10px; border:1px solid #334155; background:#0b1220; color:#fff; font-size:14px; }
    button { margin-top:18px; width:100%; padding:11px; border:0; border-radius:10px; background:#10b981; color:#fff; font-weight:600; font-size:14px; cursor:pointer; }
    button:hover { background:#059669; }
    .err { background:rgba(244,63,94,.12); border:1px solid rgba(244,63,94,.35); color:#fda4af; padding:10px 12px; border-radius:10px; font-size:12px; margin-bottom:14px; }
    .meta { margin-top:14px; font-size:11px; color:#64748b; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Autorizza EWM Agent Orchestrator</h1>
    <p>Collega MCP con il tuo account amministratore di questa istanza. Accesso a riepiloghi, direttive, triage e controllo del ciclo. Sul nodo commerciale sono disponibili risultati, consultazione CRM e preparazione di bozze interne. Conferma personale in Eco CRM per modifiche e invii.</p>
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ''}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <label for="email">Email admin</label>
      <input id="email" name="email" type="email" required value="info@ecowastemanagement.it" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required autofocus placeholder="••••••••" />
      <button type="submit">Accedi e Autorizza Plugin</button>
    </form>
    <div class="meta">Client: ${escapeHtml(params.clientId)}</div>
  </div>
</body>
</html>`;
}

// === 4. OAuth Authorize ===
mcpRouter.get('/oauth/authorize', (req, res) => {
  const clientId = String(req.query.client_id ?? '');
  const redirectUri = String(req.query.redirect_uri ?? '');
  const state = String(req.query.state ?? '');
  const codeChallenge = String(req.query.code_challenge ?? '');
  const scope = String(req.query.scope ?? 'read write');

  if (!clientId || !redirectUri || !isAllowedRedirectUri(redirectUri)) {
    res.status(400).send('Parametri OAuth non validi o redirect_uri non consentito.');
    return;
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(renderAuthorizeHtml({ clientId, redirectUri, state, codeChallenge, scope }));
});

mcpRouter.post('/oauth/authorize', async (req, res) => {
  const clientId = String(req.body?.client_id ?? '');
  const redirectUri = String(req.body?.redirect_uri ?? '');
  const state = String(req.body?.state ?? '');
  const codeChallenge = String(req.body?.code_challenge ?? '');
  const scope = String(req.body?.scope ?? 'read write');
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');

  if (!clientId || !redirectUri || !isAllowedRedirectUri(redirectUri)) {
    res.status(400).send('redirect_uri non consentito.');
    return;
  }

  const db = getPool();
  const userRes = await db.query<{ id: string; email: string; password_hash: string }>(
    'SELECT id, email, password_hash FROM users WHERE email = $1',
    [email]
  );
  const user = userRes.rows[0];
  if (!user || !verifyPassword(password, user.password_hash)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(401).send(
      renderAuthorizeHtml({
        clientId,
        redirectUri,
        state,
        codeChallenge,
        scope,
        error: 'Credenziali non valide. Riprova.',
      })
    );
    return;
  }

  const code = crypto.randomBytes(24).toString('base64url');
  authCodes.set(code, {
    uid: user.id,
    email: user.email,
    clientId,
    redirectUri,
    codeChallenge,
    scope,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });

  const redirect = new URL(redirectUri);
  redirect.searchParams.set('code', code);
  if (state) redirect.searchParams.set('state', state);
  res.redirect(302, redirect.toString());
});

// === 5. OAuth Token Endpoint (PKCE S256 + refresh_token) ===
mcpRouter.post('/oauth/token', (req, res) => {
  const grantType = String(req.body?.grant_type ?? '');

  if (grantType === 'authorization_code') {
    const code = String(req.body?.code ?? '');
    const codeVerifier = String(req.body?.code_verifier ?? '');
    const redirectUri = String(req.body?.redirect_uri ?? '');

    const record = authCodes.get(code);
    authCodes.delete(code);

    if (!record || Date.now() > record.expiresAt) {
      res.status(400).json({ error: 'invalid_grant', error_description: 'Codice scaduto o non valido' });
      return;
    }
    if (redirectUri && redirectUri !== record.redirectUri) {
      res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri non corrispondente' });
      return;
    }
    if (record.codeChallenge) {
      const computed = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
      if (computed !== record.codeChallenge) {
        res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE code_verifier non valido' });
        return;
      }
    }

    const accessToken = createSignedToken({
      typ: 'mcp_access',
      uid: record.uid,
      email: record.email,
      scope: record.scope,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });
    const refreshToken = createSignedToken({
      typ: 'mcp_refresh',
      uid: record.uid,
      email: record.email,
      scope: record.scope,
      exp: Date.now() + 90 * 24 * 60 * 60 * 1000,
    });

    res.json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 30 * 24 * 60 * 60,
      refresh_token: refreshToken,
      scope: record.scope,
    });
    return;
  }

  if (grantType === 'refresh_token') {
    const rt = String(req.body?.refresh_token ?? '');
    const payload = verifySignedToken(rt);
    if (!payload || payload.typ !== 'mcp_refresh') {
      res.status(400).json({ error: 'invalid_grant', error_description: 'refresh_token non valido' });
      return;
    }
    const accessToken = createSignedToken({
      typ: 'mcp_access',
      uid: payload.uid,
      email: payload.email,
      scope: payload.scope ?? 'read write',
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });
    res.json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 30 * 24 * 60 * 60,
      refresh_token: rt,
      scope: payload.scope ?? 'read write',
    });
    return;
  }

  res.status(400).json({ error: 'unsupported_grant_type' });
});

// === 6. MCP Tool Definitions (compatti per consumo minimo di token) ===
const MCP_TOOLS = [
  {
    name: 'get_summary',
    description:
      'Restituisce una fotografia compatta in 1 sola chiamata: stato Orchestrator, RAM/CPU, conteggi bug, ultimo piano strategico AI, direttive attive e top 10 bug verificati aperti.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_findings',
    description:
      'Elenco compatto dei bug/finding (default: verificati e aperti) con filtri opzionali per severita, categoria, stato triage e testo.',
    inputSchema: {
      type: 'object',
      properties: {
        severity: { type: 'string', enum: ['all', 'critical', 'high', 'medium', 'low', 'info'] },
        category: { type: 'string' },
        triage_status: { type: 'string', enum: ['open', 'all', 'new', 'confirmed', 'resolved', 'false_positive', 'ignored'] },
        verifier_status: { type: 'string', enum: ['verified', 'pending', 'rejected', 'all'] },
        q: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
  },
  {
    name: 'get_finding_detail',
    description: 'Restituisce tutti i dettagli (descrizione, snippet di codice, fix suggerito, note del verificatore) di un singolo finding.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', description: 'UUID del finding' } },
    },
  },
  {
    name: 'update_finding_triage',
    description: 'Aggiorna lo stato di triage di un singolo finding (confirmed, resolved, false_positive, ignored, new).',
    inputSchema: {
      type: 'object',
      required: ['id', 'triage_status'],
      properties: {
        id: { type: 'string' },
        triage_status: { type: 'string', enum: ['new', 'confirmed', 'false_positive', 'resolved', 'ignored'] },
        notes: { type: 'string' },
      },
    },
  },
  {
    name: 'batch_update_triage',
    description: 'Aggiorna lo stato di triage di piu finding in una sola chiamata (max 50 ID).',
    inputSchema: {
      type: 'object',
      required: ['ids', 'triage_status'],
      properties: {
        ids: { type: 'array', items: { type: 'string' }, maxItems: 50 },
        triage_status: { type: 'string', enum: ['new', 'confirmed', 'false_positive', 'resolved', 'ignored'] },
        notes: { type: 'string' },
      },
    },
  },
  {
    name: 'create_directive',
    description: 'Invia una nuova direttiva strategica in italiano all AI Orchestrator.',
    inputSchema: {
      type: 'object',
      required: ['directive_text'],
      properties: {
        directive_text: { type: 'string' },
        priority: { type: 'string', enum: ['high', 'normal'] },
        replan_now: { type: 'boolean' },
        cancel_pending_queue: { type: 'boolean' },
      },
    },
  },
  {
    name: 'request_replan',
    description: 'Prenota una nuova pianificazione dell AI Orchestrator al termine del run corrente.',
    inputSchema: {
      type: 'object',
      properties: { cancel_pending_queue: { type: 'boolean' } },
    },
  },
  {
    name: 'control_orchestrator',
    description: 'Mette in pausa immediata o riprende il ciclo H24 dell Orchestrator.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: { action: { type: 'string', enum: ['pause', 'resume'] } },
    },
  },
];

async function executeMcpTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const db = getPool();

  if (name === 'get_summary') {
    const [status, statsRes, planRes, directivesRes, topFindingsRes] = await Promise.all([
      orchestratorEngine.getStatus(),
      db.query(`
        SELECT
          COUNT(*) FILTER (WHERE verifier_status = 'verified' AND triage_status <> 'resolved')::int AS verified_open,
          COUNT(*) FILTER (WHERE verifier_status = 'verified' AND severity = 'critical' AND triage_status IN ('new', 'confirmed'))::int AS open_critical,
          COUNT(*) FILTER (WHERE verifier_status = 'verified' AND severity = 'high' AND triage_status IN ('new', 'confirmed'))::int AS open_high,
          COUNT(*) FILTER (WHERE verifier_status = 'pending')::int AS pending,
          COUNT(*) FILTER (WHERE verifier_status = 'rejected')::int AS rejected,
          COUNT(*) FILTER (WHERE triage_status = 'resolved')::int AS resolved
        FROM findings
      `),
      db.query(`SELECT strategic_summary, focus_areas_json, tasks_created, created_at FROM orchestrator_plans ORDER BY created_at DESC LIMIT 1`),
      db.query(`SELECT id, priority, directive_text FROM orchestrator_directives WHERE active = TRUE ORDER BY created_at DESC LIMIT 8`),
      db.query(`
        SELECT id, severity, category, title, target_ref, triage_status, confidence
        FROM findings
        WHERE verifier_status = 'verified' AND triage_status IN ('new', 'confirmed')
        ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 ELSE 5 END, last_seen_at DESC
        LIMIT 10
      `),
    ]);
    return {
      orchestrator: {
        state: status.state,
        paused: status.paused,
        current_agent: status.currentAgentName,
        current_unit: status.currentUnitTitle,
        profile: status.resources.profile,
        active_model: status.resources.activeModel,
        host_load_1m: status.resources.hostLoad1m,
        host_free_ram_gb: status.resources.hostAvailableRamGb,
      },
      stats: statsRes.rows[0],
      latest_plan: planRes.rows[0] ?? null,
      active_directives: directivesRes.rows,
      top_open_findings: topFindingsRes.rows,
    };
  }

  if (name === 'list_findings') {
    const conditions: string[] = [];
    const params: unknown[] = [];
    const addFilter = (sql: string, val: unknown) => {
      params.push(val);
      conditions.push(sql.replace('?', `$${params.length}`));
    };
    const verifierStatus = typeof args.verifier_status === 'string' ? args.verifier_status : 'verified';
    const triageStatus = typeof args.triage_status === 'string' ? args.triage_status : 'open';
    if (verifierStatus !== 'all') addFilter('f.verifier_status = ?', verifierStatus);
    if (triageStatus === 'open') conditions.push(`f.triage_status IN ('new', 'confirmed')`);
    else if (triageStatus !== 'all') addFilter('f.triage_status = ?', triageStatus);
    if (typeof args.severity === 'string' && args.severity !== 'all') addFilter('f.severity = ?', args.severity);
    if (typeof args.category === 'string' && args.category !== 'all') addFilter('f.category = ?', args.category);
    if (typeof args.q === 'string' && args.q.trim()) {
      params.push(`%${args.q.trim()}%`);
      const idx = params.length;
      conditions.push(`(f.title ILIKE $${idx} OR f.description ILIKE $${idx} OR f.target_ref ILIKE $${idx})`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(100, Math.max(1, Number(args.limit ?? 25) || 25));
    const res = await db.query(
      `SELECT f.id, f.severity, f.category, f.confidence, f.triage_status, f.verifier_status, f.title, f.target_ref, LEFT(f.description, 220) AS short_description, f.last_seen_at
       FROM findings f ${where}
       ORDER BY CASE f.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 ELSE 5 END, f.last_seen_at DESC
       LIMIT ${limit}`,
      params
    );
    return { count: res.rows.length, findings: res.rows };
  }

  if (name === 'get_finding_detail') {
    const res = await db.query(
      `SELECT f.*, a.name AS agent_name FROM findings f LEFT JOIN agents a ON a.id = f.agent_id WHERE f.id = $1`,
      [String(args.id ?? '')]
    );
    return res.rows[0] ?? { error: 'Finding non trovato' };
  }

  if (name === 'update_finding_triage') {
    const res = await db.query(
      `UPDATE findings SET triage_status = $1, verifier_notes = COALESCE($2, verifier_notes), updated_at = NOW() WHERE id = $3 RETURNING id, title, triage_status`,
      [String(args.triage_status), typeof args.notes === 'string' ? args.notes : null, String(args.id)]
    );
    return res.rows[0] ?? { error: 'Finding non trovato' };
  }

  if (name === 'batch_update_triage') {
    const ids = Array.isArray(args.ids) ? args.ids.map(String).slice(0, 50) : [];
    const res = await db.query(
      `UPDATE findings SET triage_status = $1, verifier_notes = COALESCE($2, verifier_notes), updated_at = NOW() WHERE id = ANY($3::uuid[]) RETURNING id, triage_status`,
      [String(args.triage_status), typeof args.notes === 'string' ? args.notes : null, ids]
    );
    return { updated_count: res.rowCount ?? 0, updated: res.rows };
  }

  if (name === 'create_directive') {
    const mRes = await db.query<{ id: string }>('SELECT id FROM missions WHERE enabled = TRUE ORDER BY created_at ASC LIMIT 1');
    const missionId = mRes.rows[0]?.id;
    if (!missionId) return { error: 'Nessuna missione attiva' };
    const text = String(args.directive_text ?? '').trim();
    const priority = args.priority === 'normal' ? 'normal' : 'high';
    const inserted = await db.query(
      `INSERT INTO orchestrator_directives (mission_id, directive_text, priority, active) VALUES ($1, $2, $3, TRUE) RETURNING id, directive_text, priority`,
      [missionId, text, priority]
    );
    if (args.replan_now === true) {
      await orchestratorEngine.requestReplan(missionId, args.cancel_pending_queue === true);
    }
    return { created: inserted.rows[0] };
  }

  if (name === 'request_replan') {
    const mRes = await db.query<{ id: string }>('SELECT id FROM missions WHERE enabled = TRUE ORDER BY created_at ASC LIMIT 1');
    const missionId = mRes.rows[0]?.id;
    if (!missionId) return { error: 'Nessuna missione attiva' };
    await orchestratorEngine.requestReplan(missionId, args.cancel_pending_queue !== false);
    return { ok: true, mission_id: missionId };
  }

  if (name === 'control_orchestrator') {
    if (args.action === 'pause') {
      await orchestratorEngine.pause();
      return { ok: true, paused: true };
    }
    if (args.action === 'resume') {
      await orchestratorEngine.resume();
      return { ok: true, paused: false };
    }
    return { error: 'Azione non valida' };
  }

  throw new Error(`Tool sconosciuto: ${name}`);
}

async function officeCaller(req: Request) {
  if (getConfig().SEED_DEFAULT_MISSION) return null;
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const data = token && verifySignedToken(token);
  if (!data || data.typ !== 'mcp_access' || typeof data.uid !== 'string' ||
      typeof data.exp !== 'number' || typeof data.scope !== 'string') return null;
  const scopes = data.scope.split(/\s+/);
  if (!scopes.includes('read')) return null;
  const user = await getPool().query("SELECT role FROM users WHERE id=$1",[data.uid]);
  if(user.rows[0]?.role !== 'admin') return null;
  return {uid:data.uid,write:scopes.includes('write')};
}

// === 7. MCP Streamable HTTP Endpoint (/mcp) ===
mcpRouter.post('/mcp', async (req: Request, res: Response) => {
  const origin = getPublicOrigin(req);
  if (!verifyMcpBearer(req)) {
    res.setHeader(
      'WWW-Authenticate',
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`
    );
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const body = req.body as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  if (!body || body.jsonrpc !== '2.0' || !body.method) {
    res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    return;
  }

  // Notifications (no id) -> 202 Accepted
  if (body.id === undefined) {
    res.status(202).end();
    return;
  }

  const id = body.id;
  try {
    if (body.method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'ewm-agent-orchestrator', version: mcpVersion },
        },
      });
      return;
    }

    if (body.method === 'ping') {
      res.json({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (body.method === 'tools/list') {
      const caller = await officeCaller(req);
      const tools = caller ? [...MCP_TOOLS, ...nodeTools(caller.write)] : MCP_TOOLS;
      res.json({ jsonrpc: '2.0', id, result: { tools } });
      return;
    }

    if (body.method === 'tools/call') {
      const toolName = String(body.params?.name ?? '');
      const toolArgs = (body.params?.arguments as Record<string, unknown>) ?? {};
      if (toolName.startsWith('commercial_')) {
        try {
          const caller = await officeCaller(req);
          if (!caller) throw Error();
          const value = await nodeCall(toolName, toolArgs, caller.uid, caller.write);
          res.json({jsonrpc:'2.0',id,result:{content:[{type:'text',text:JSON.stringify(value)}]}});
        } catch {
          res.json({jsonrpc:'2.0',id,result:{isError:true,content:[{type:'text',
            text:'Operazione non disponibile. Verifica autorizzazione admin, campi, duplicati e disponibilità del servizio.'}]}});
        }
        return;
      }
      const output = await executeMcpTool(toolName, toolArgs);
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
        },
      });
      return;
    }

    res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${body.method}` },
    });
  } catch (err) {
    res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
    });
  }
});

mcpRouter.get('/mcp', (req, res) => {
  const origin = getPublicOrigin(req);
  if (!verifyMcpBearer(req)) {
    res.setHeader(
      'WWW-Authenticate',
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`
    );
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  res.status(405).json({ error: 'Use POST /mcp for Streamable HTTP JSON-RPC' });
});
