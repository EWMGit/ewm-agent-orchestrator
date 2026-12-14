import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getConfig } from '../config.js';
import { getPool } from '../db/pool.js';

export const SESSION_COOKIE_NAME = 'ewm_orch_session';
/** Ogni quanto aggiornare last_seen_at: evita una scrittura su DB a ogni richiesta. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface SessionPayload {
  uid: string;
  email: string;
  role: string;
  /** id della sessione in auth_sessions */
  sid: string;
  trusted: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: SessionPayload;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexKey, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface SessionPolicy {
  idleTimeoutSec: number;
  maxAgeMs: number;
}

/** Durata di inattivita e massima di una sessione, normale o di un dispositivo fidato. */
export function sessionPolicy(trusted: boolean): SessionPolicy {
  const cfg = getConfig();
  if (trusted) {
    return {
      idleTimeoutSec: cfg.TRUSTED_DEVICE_IDLE_DAYS * 24 * 60 * 60,
      maxAgeMs: cfg.TRUSTED_DEVICE_MAX_DAYS * 24 * 60 * 60 * 1000,
    };
  }
  return {
    idleTimeoutSec: cfg.SESSION_IDLE_MINUTES * 60,
    maxAgeMs: cfg.SESSION_MAX_HOURS * 60 * 60 * 1000,
  };
}

export interface NewSessionOptions {
  userId: string;
  trusted: boolean;
  mfaVerified: boolean;
  deviceName: string;
  userAgent: string;
  ip: string;
}

/** Crea la sessione su DB e imposta il cookie. Il cookie contiene solo un token casuale. */
export async function startSession(res: Response, opts: NewSessionOptions): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const policy = sessionPolicy(opts.trusted);
  const expiresAt = new Date(Date.now() + policy.maxAgeMs);
  const db = getPool();
  const result = await db.query<{ id: string }>(
    `INSERT INTO auth_sessions
       (user_id, token_hash, trusted, mfa_verified, device_name, user_agent, ip, idle_timeout_sec, absolute_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      opts.userId,
      hashSessionToken(token),
      opts.trusted,
      opts.mfaVerified,
      opts.deviceName.slice(0, 80),
      opts.userAgent.slice(0, 400),
      opts.ip.slice(0, 64),
      policy.idleTimeoutSec,
      expiresAt,
    ]
  );
  // Pulizia leggera delle sessioni scadute da piu di un giorno
  await db.query(
    `DELETE FROM auth_sessions
     WHERE absolute_expires_at < NOW() - INTERVAL '1 day'
        OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '1 day')
        OR last_seen_at + make_interval(secs => idle_timeout_sec) < NOW() - INTERVAL '1 day'`
  );
  setSessionCookie(res, token, policy.maxAgeMs);
  return result.rows[0].id;
}

/** Trasforma la sessione corrente in dispositivo fidato (o il contrario) e rinnova il cookie. */
export async function setSessionTrust(
  req: Request,
  res: Response,
  sessionId: string,
  trusted: boolean,
  deviceName?: string
): Promise<void> {
  const policy = sessionPolicy(trusted);
  await getPool().query(
    `UPDATE auth_sessions
     SET trusted = $2,
         idle_timeout_sec = $3,
         absolute_expires_at = $4,
         device_name = COALESCE(NULLIF($5, ''), device_name),
         last_seen_at = NOW()
     WHERE id = $1`,
    [sessionId, trusted, policy.idleTimeoutSec, new Date(Date.now() + policy.maxAgeMs), (deviceName ?? '').slice(0, 80)]
  );
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof token === 'string') setSessionCookie(res, token, policy.maxAgeMs);
}

function setSessionCookie(res: Response, token: string, maxAgeMs: number): void {
  const { COOKIE_SECURE } = getConfig();
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    maxAge: maxAgeMs,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  const { COOKIE_SECURE } = getConfig();
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/',
  });
}

export async function revokeSessionByToken(token: string): Promise<void> {
  await getPool().query(
    'UPDATE auth_sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL',
    [hashSessionToken(token)]
  );
}

/** Legge la sessione dal cookie. Restituisce null se manca, e revocata o scaduta. */
export async function loadSession(req: Request): Promise<SessionPayload | null> {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const db = getPool();
  const result = await db.query<{
    id: string;
    user_id: string;
    trusted: boolean;
    last_seen_at: Date;
    email: string;
    role: string;
  }>(
    `SELECT s.id, s.user_id, s.trusted, s.last_seen_at, u.email, u.role
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.absolute_expires_at > NOW()
       AND s.last_seen_at + make_interval(secs => s.idle_timeout_sec) > NOW()`,
    [hashSessionToken(token)]
  );
  const row = result.rows[0];
  if (!row) return null;

  if (Date.now() - new Date(row.last_seen_at).getTime() > TOUCH_INTERVAL_MS) {
    await db.query('UPDATE auth_sessions SET last_seen_at = NOW(), ip = $2 WHERE id = $1', [
      row.id,
      (req.ip ?? '').slice(0, 64),
    ]);
  }
  return { uid: row.user_id, email: row.email, role: row.role, sid: row.id, trusted: row.trusted };
}

function verifyBearerExternalKey(req: Request): boolean {
  const configured = getConfig().EXTERNAL_API_KEY.trim();
  if (!configured || configured.length < 16) return false;
  const auth = req.headers.authorization ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.slice(7).trim();
  const a = Buffer.from(token);
  const b = Buffer.from(configured);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const session = await loadSession(req);
  if (session) {
    req.user = session;
    next();
    return;
  }
  if (verifyBearerExternalKey(req)) {
    req.user = {
      uid: 'hub-proxy',
      email: 'hub@internal',
      role: 'admin',
      sid: 'hub-proxy',
      trusted: true,
    };
    next();
    return;
  }
  res.status(401).json({ error: 'Non autenticato' });
}
