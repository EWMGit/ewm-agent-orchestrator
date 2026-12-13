import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { describeUserAgent, FailureLimiter } from '../auth/rateLimit.js';
import {
  clearSessionCookie,
  requireAuth,
  revokeSessionByToken,
  SESSION_COOKIE_NAME,
  sessionPolicy,
  setSessionTrust,
  startSession,
  verifyPassword,
} from '../auth/session.js';
import { buildOtpauthUri, decryptSecret, encryptSecret, generateTotpSecret, verifyTotp } from '../auth/totp.js';
import {
  consumeLoginChallenge,
  createLoginChallenge,
  getTwoFactorState,
  MFA_CHALLENGE_TTL_MS,
  MFA_COOKIE_NAME,
  replaceRecoveryCodes,
  useLoginChallenge,
  verifySecondFactor,
} from '../auth/twoFactor.js';
import { getConfig } from '../config.js';
import { getPool } from '../db/pool.js';

export const authRouter = Router();

const WINDOW_MS = 15 * 60 * 1000;
const ipLimiter = new FailureLimiter(10, WINDOW_MS);
const emailLimiter = new FailureLimiter(20, WINDOW_MS);
const secondFactorLimiter = new FailureLimiter(5, WINDOW_MS);
/** La configurazione del 2FA in sospeso vale 15 minuti. */
const PENDING_TOTP_TTL_MS = 15 * 60 * 1000;

function tooMany(res: Response, seconds: number): void {
  res.setHeader('Retry-After', String(seconds));
  res.status(429).json({
    error: `Troppi tentativi falliti. Riprova tra ${Math.max(1, Math.ceil(seconds / 60))} minuti.`,
  });
}

function clientIp(req: Request): string {
  return (req.ip ?? '').slice(0, 64);
}

function setMfaCookie(res: Response, id: string): void {
  res.cookie(MFA_COOKIE_NAME, id, {
    httpOnly: true,
    sameSite: 'strict',
    secure: getConfig().COOKIE_SECURE,
    maxAge: MFA_CHALLENGE_TTL_MS,
    path: '/api/auth',
  });
}

function clearMfaCookie(res: Response): void {
  res.clearCookie(MFA_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'strict',
    secure: getConfig().COOKIE_SECURE,
    path: '/api/auth',
  });
}

async function loadUser(userId: string) {
  const r = await getPool().query<{ id: string; email: string; role: string; password_hash: string }>(
    'SELECT id, email, role, password_hash FROM users WHERE id = $1',
    [userId]
  );
  return r.rows[0] ?? null;
}

/** Verifica il secondo fattore con limite di tentativi per utente. Risponde da sola in caso di errore. */
async function checkSecondFactor(
  res: Response,
  userId: string,
  code: string,
  allowRecovery: boolean
): Promise<boolean> {
  const key = `2fa:${userId}`;
  const wait = secondFactorLimiter.blockedFor(key);
  if (wait) {
    tooMany(res, wait);
    return false;
  }
  const result = await verifySecondFactor(userId, code, { allowRecovery });
  if (!result.ok) {
    secondFactorLimiter.fail(key);
    res.status(401).json({ error: 'Codice non valido o già usato' });
    return false;
  }
  secondFactorLimiter.reset(key);
  return true;
}

/* ------------------------------------------------------------------ */
/* Accesso                                                             */
/* ------------------------------------------------------------------ */

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(500),
});

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email o password non validi' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const ipKey = `ip:${clientIp(req)}`;
  const emailKey = `email:${email}`;
  const wait = Math.max(ipLimiter.blockedFor(ipKey), emailLimiter.blockedFor(emailKey));
  if (wait) {
    tooMany(res, wait);
    return;
  }

  const result = await getPool().query<{
    id: string;
    email: string;
    password_hash: string;
    role: string;
    totp_enabled: boolean;
  }>(
    'SELECT id, email, password_hash, role, (totp_secret_enc IS NOT NULL) AS totp_enabled FROM users WHERE email = $1',
    [email]
  );

  const user = result.rows[0];
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    ipLimiter.fail(ipKey);
    emailLimiter.fail(emailKey);
    res.status(401).json({ error: 'Credenziali non valide' });
    return;
  }
  ipLimiter.reset(ipKey);
  emailLimiter.reset(emailKey);

  if (user.totp_enabled) {
    setMfaCookie(res, createLoginChallenge(user.id));
    res.json({ mfa_required: true });
    return;
  }

  const ua = String(req.headers['user-agent'] ?? '');
  await startSession(res, {
    userId: user.id,
    trusted: false,
    mfaVerified: false,
    deviceName: describeUserAgent(ua),
    userAgent: ua,
    ip: clientIp(req),
  });
  res.json({ user: { id: user.id, email: user.email, role: user.role, two_factor_enabled: false } });
});

const login2faSchema = z.object({
  code: z.string().min(6).max(20),
  remember_device: z.boolean().optional().default(false),
  device_name: z.string().max(80).optional(),
});

authRouter.post('/login/2fa', async (req, res) => {
  const parsed = login2faSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Codice non valido' });
    return;
  }
  const challengeId = req.cookies?.[MFA_COOKIE_NAME];
  const userId = useLoginChallenge(typeof challengeId === 'string' ? challengeId : undefined);
  if (!userId) {
    clearMfaCookie(res);
    res.status(401).json({ error: 'Verifica scaduta: inserisci di nuovo email e password', restart: true });
    return;
  }
  if (!(await checkSecondFactor(res, userId, parsed.data.code, true))) return;

  consumeLoginChallenge(challengeId as string);
  clearMfaCookie(res);
  const user = await loadUser(userId);
  if (!user) {
    res.status(401).json({ error: 'Utente non trovato', restart: true });
    return;
  }
  const ua = String(req.headers['user-agent'] ?? '');
  await startSession(res, {
    userId: user.id,
    trusted: parsed.data.remember_device,
    mfaVerified: true,
    deviceName: parsed.data.device_name?.trim() || describeUserAgent(ua),
    userAgent: ua,
    ip: clientIp(req),
  });
  res.json({ user: { id: user.id, email: user.email, role: user.role, two_factor_enabled: true } });
});

authRouter.post('/logout', async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof token === 'string') await revokeSessionByToken(token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const tf = await getTwoFactorState(req.user!.uid);
  res.json({
    user: {
      id: req.user!.uid,
      email: req.user!.email,
      role: req.user!.role,
      two_factor_enabled: tf.enabled,
    },
  });
});

/* ------------------------------------------------------------------ */
/* Pagina Sicurezza: stato 2FA, sessioni e dispositivi                 */
/* ------------------------------------------------------------------ */

authRouter.get('/security', requireAuth, async (req, res) => {
  const cfg = getConfig();
  const tf = await getTwoFactorState(req.user!.uid);
  const sessions = await getPool().query<{
    id: string;
    trusted: boolean;
    mfa_verified: boolean;
    device_name: string;
    ip: string;
    created_at: Date;
    last_seen_at: Date;
    expires_at: Date;
  }>(
    `SELECT id, trusted, mfa_verified, device_name, ip, created_at, last_seen_at,
            LEAST(absolute_expires_at, last_seen_at + make_interval(secs => idle_timeout_sec)) AS expires_at
     FROM auth_sessions
     WHERE user_id = $1
       AND revoked_at IS NULL
       AND absolute_expires_at > NOW()
       AND last_seen_at + make_interval(secs => idle_timeout_sec) > NOW()
     ORDER BY trusted DESC, last_seen_at DESC`,
    [req.user!.uid]
  );
  res.json({
    two_factor_enabled: tf.enabled,
    recovery_codes_remaining: tf.recoveryCodesRemaining,
    policy: {
      idle_minutes: cfg.SESSION_IDLE_MINUTES,
      max_hours: cfg.SESSION_MAX_HOURS,
      trusted_idle_days: cfg.TRUSTED_DEVICE_IDLE_DAYS,
      trusted_max_days: cfg.TRUSTED_DEVICE_MAX_DAYS,
    },
    sessions: sessions.rows.map((s) => ({ ...s, current: s.id === req.user!.sid })),
  });
});

/* ------------------------------------------------------------------ */
/* Attivazione e gestione del 2FA                                      */
/* ------------------------------------------------------------------ */

const passwordSchema = z.object({ password: z.string().min(1).max(500) });

/** Passo 1: con la password genera un segreto in sospeso. Il 2FA non e ancora attivo. */
authRouter.post('/2fa/setup', requireAuth, async (req, res) => {
  const parsed = passwordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Password obbligatoria' });
    return;
  }
  const user = await loadUser(req.user!.uid);
  const key = `pwd:${req.user!.uid}`;
  const wait = secondFactorLimiter.blockedFor(key);
  if (wait) {
    tooMany(res, wait);
    return;
  }
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    secondFactorLimiter.fail(key);
    res.status(401).json({ error: 'Password non corretta' });
    return;
  }
  secondFactorLimiter.reset(key);
  const tf = await getTwoFactorState(user.id);
  if (tf.enabled) {
    res.status(409).json({ error: 'Il 2FA è già attivo' });
    return;
  }
  const secret = generateTotpSecret();
  await getPool().query(
    'UPDATE users SET totp_pending_enc = $2, totp_pending_created_at = NOW() WHERE id = $1',
    [user.id, encryptSecret(secret, getConfig().SESSION_SECRET)]
  );
  res.json({ secret, otpauth_uri: buildOtpauthUri(secret, user.email) });
});

const codeSchema = z.object({ code: z.string().min(6).max(20) });

/** Passo 2: con un codice valido dall'app attiva il 2FA e restituisce i codici di recupero. */
authRouter.post('/2fa/enable', requireAuth, async (req, res) => {
  const parsed = codeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Codice non valido' });
    return;
  }
  const userId = req.user!.uid;
  const key = `2fa:${userId}`;
  const wait = secondFactorLimiter.blockedFor(key);
  if (wait) {
    tooMany(res, wait);
    return;
  }
  const db = getPool();
  const row = await db.query<{ totp_pending_enc: string | null; totp_pending_created_at: Date | null }>(
    'SELECT totp_pending_enc, totp_pending_created_at FROM users WHERE id = $1',
    [userId]
  );
  const pending = row.rows[0];
  if (
    !pending?.totp_pending_enc ||
    !pending.totp_pending_created_at ||
    Date.now() - new Date(pending.totp_pending_created_at).getTime() > PENDING_TOTP_TTL_MS
  ) {
    res.status(409).json({ error: 'Configurazione scaduta: ricomincia dall’inizio', restart: true });
    return;
  }
  const secret = decryptSecret(pending.totp_pending_enc, getConfig().SESSION_SECRET);
  const step = secret ? verifyTotp(secret, parsed.data.code) : null;
  if (step === null) {
    secondFactorLimiter.fail(key);
    res.status(401).json({ error: 'Codice non valido: controlla che l’ora del telefono sia automatica' });
    return;
  }
  secondFactorLimiter.reset(key);

  const client = await db.connect();
  let codes: string[];
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE users
       SET totp_secret_enc = totp_pending_enc, totp_pending_enc = NULL, totp_pending_created_at = NULL,
           totp_enabled_at = NOW(), totp_last_step = $2
       WHERE id = $1`,
      [userId, step]
    );
    codes = await replaceRecoveryCodes(client, userId);
    // Le altre sessioni erano state aperte senza 2FA: le chiudiamo. Questa diventa verificata.
    await client.query(
      'UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL',
      [userId, req.user!.sid]
    );
    await client.query('UPDATE auth_sessions SET mfa_verified = TRUE WHERE id = $1', [req.user!.sid]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  res.json({ recovery_codes: codes });
});

/** Disattiva il 2FA: servono password e un codice (anche di recupero). */
authRouter.post('/2fa/disable', requireAuth, async (req, res) => {
  const parsed = z.object({ password: z.string().min(1).max(500), code: z.string().min(6).max(20) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Password e codice obbligatori' });
    return;
  }
  const userId = req.user!.uid;
  const user = await loadUser(userId);
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    secondFactorLimiter.fail(`2fa:${userId}`);
    res.status(401).json({ error: 'Password non corretta' });
    return;
  }
  if (!(await checkSecondFactor(res, userId, parsed.data.code, true))) return;

  const db = getPool();
  await db.query(
    `UPDATE users SET totp_secret_enc = NULL, totp_pending_enc = NULL, totp_pending_created_at = NULL,
            totp_enabled_at = NULL, totp_last_step = NULL
     WHERE id = $1`,
    [userId]
  );
  await db.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [userId]);
  // Senza 2FA niente dispositivi fidati: chiudiamo tutte le altre sessioni e riportiamo questa a durata normale
  await db.query(
    'UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL',
    [userId, req.user!.sid]
  );
  if (req.user!.trusted) await setSessionTrust(req, res, req.user!.sid, false);
  res.json({ ok: true });
});

/** Genera nuovi codici di recupero (invalida i precedenti). */
authRouter.post('/2fa/recovery-codes', requireAuth, async (req, res) => {
  const parsed = codeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Codice non valido' });
    return;
  }
  const userId = req.user!.uid;
  if (!(await checkSecondFactor(res, userId, parsed.data.code, false))) return;
  const codes = await replaceRecoveryCodes(getPool(), userId);
  res.json({ recovery_codes: codes });
});

/* ------------------------------------------------------------------ */
/* Sessioni e dispositivi fidati                                       */
/* ------------------------------------------------------------------ */

/** Rende fidato il dispositivo corrente: serve il 2FA attivo e un codice dall'app. */
authRouter.post('/sessions/current/trust', requireAuth, async (req, res) => {
  const parsed = z.object({ code: z.string().min(6).max(20), device_name: z.string().max(80).optional() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Codice non valido' });
    return;
  }
  const userId = req.user!.uid;
  const tf = await getTwoFactorState(userId);
  if (!tf.enabled) {
    res.status(409).json({ error: 'Attiva prima il 2FA per poter rendere fidato un dispositivo' });
    return;
  }
  if (!(await checkSecondFactor(res, userId, parsed.data.code, false))) return;
  await setSessionTrust(req, res, req.user!.sid, true, parsed.data.device_name?.trim());
  await getPool().query('UPDATE auth_sessions SET mfa_verified = TRUE WHERE id = $1', [req.user!.sid]);
  const policy = sessionPolicy(true);
  res.json({ ok: true, expires_in_days: Math.round(policy.maxAgeMs / 86_400_000) });
});

/** Toglie la fiducia a un dispositivo senza scollegarlo: tornera a scadere come una sessione normale. */
authRouter.post('/sessions/:id/untrust', requireAuth, async (req, res) => {
  const id = String(req.params.id);
  if (!z.string().uuid().safeParse(id).success) {
    res.status(400).json({ error: 'Sessione non valida' });
    return;
  }
  if (id === req.user!.sid) {
    await setSessionTrust(req, res, id, false);
  } else {
    const policy = sessionPolicy(false);
    await getPool().query(
      `UPDATE auth_sessions SET trusted = FALSE, idle_timeout_sec = $3,
              absolute_expires_at = LEAST(absolute_expires_at, NOW() + make_interval(secs => $3::int))
       WHERE id = $1 AND user_id = $2`,
      [id, req.user!.uid, policy.idleTimeoutSec]
    );
  }
  res.json({ ok: true });
});

authRouter.delete('/sessions/:id', requireAuth, async (req, res) => {
  const id = String(req.params.id);
  if (!z.string().uuid().safeParse(id).success) {
    res.status(400).json({ error: 'Sessione non valida' });
    return;
  }
  await getPool().query(
    'UPDATE auth_sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL',
    [id, req.user!.uid]
  );
  if (id === req.user!.sid) clearSessionCookie(res);
  res.json({ ok: true, current: id === req.user!.sid });
});

authRouter.post('/sessions/revoke-others', requireAuth, async (req, res) => {
  const r = await getPool().query(
    'UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL',
    [req.user!.uid, req.user!.sid]
  );
  res.json({ ok: true, revoked: r.rowCount ?? 0 });
});
