import crypto from 'node:crypto';
import type pg from 'pg';
import { getConfig } from '../config.js';
import { getPool } from '../db/pool.js';
import {
  decryptSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  looksLikeRecoveryCode,
  verifyTotp,
} from './totp.js';

export interface TwoFactorState {
  enabled: boolean;
  recoveryCodesRemaining: number;
}

export async function getTwoFactorState(userId: string): Promise<TwoFactorState> {
  const res = await getPool().query<{ enabled: boolean; remaining: string }>(
    `SELECT (u.totp_secret_enc IS NOT NULL) AS enabled,
            (SELECT COUNT(*) FROM user_recovery_codes r WHERE r.user_id = u.id AND r.used_at IS NULL)::text AS remaining
     FROM users u WHERE u.id = $1`,
    [userId]
  );
  const row = res.rows[0];
  return { enabled: Boolean(row?.enabled), recoveryCodesRemaining: Number(row?.remaining ?? 0) };
}

export type SecondFactorResult = { ok: true; method: 'totp' | 'recovery' } | { ok: false };

/**
 * Verifica un codice TOTP (6 cifre) o, se permesso, un codice di recupero monouso.
 * Il TOTP e protetto contro il riuso dello stesso codice; il codice di recupero viene consumato.
 */
export async function verifySecondFactor(
  userId: string,
  code: string,
  opts: { allowRecovery: boolean }
): Promise<SecondFactorResult> {
  const db = getPool();
  const res = await db.query<{ totp_secret_enc: string | null }>(
    'SELECT totp_secret_enc FROM users WHERE id = $1',
    [userId]
  );
  const enc = res.rows[0]?.totp_secret_enc;
  if (!enc) return { ok: false };

  if (opts.allowRecovery && looksLikeRecoveryCode(code)) {
    const used = await db.query(
      `UPDATE user_recovery_codes SET used_at = NOW()
       WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
       RETURNING id`,
      [userId, hashRecoveryCode(code)]
    );
    return used.rowCount ? { ok: true, method: 'recovery' } : { ok: false };
  }

  const secret = decryptSecret(enc, getConfig().SESSION_SECRET);
  if (!secret) {
    console.error('[auth] Impossibile decifrare il segreto 2FA: SESSION_SECRET e cambiato? Usa un codice di recupero.');
    return { ok: false };
  }
  const step = verifyTotp(secret, code);
  if (step === null) return { ok: false };
  // Anti-replay: accetta solo passi successivi all'ultimo usato
  const claimed = await db.query(
    `UPDATE users SET totp_last_step = $2
     WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)
     RETURNING id`,
    [userId, step]
  );
  return claimed.rowCount ? { ok: true, method: 'totp' } : { ok: false };
}

/** Sostituisce tutti i codici di recupero dell'utente e restituisce quelli nuovi (in chiaro, una sola volta). */
export async function replaceRecoveryCodes(client: pg.PoolClient | pg.Pool, userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes();
  await client.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [userId]);
  for (const code of codes) {
    await client.query('INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)', [
      userId,
      hashRecoveryCode(code),
    ]);
  }
  return codes;
}

/* ------------------------------------------------------------------ */
/* Sfida di accesso tra password e secondo fattore (in memoria, 5 min) */
/* ------------------------------------------------------------------ */

export const MFA_COOKIE_NAME = 'ewm_orch_mfa';
export const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MFA_MAX_ATTEMPTS = 5;
const challenges = new Map<string, { userId: string; expiresAt: number; attempts: number }>();

export function createLoginChallenge(userId: string): string {
  const now = Date.now();
  for (const [k, v] of challenges) if (v.expiresAt <= now) challenges.delete(k);
  const id = crypto.randomBytes(24).toString('base64url');
  challenges.set(id, { userId, expiresAt: now + MFA_CHALLENGE_TTL_MS, attempts: 0 });
  return id;
}

/** Restituisce l'utente della sfida se ancora valida e conta il tentativo. */
export function useLoginChallenge(id: string | undefined): string | null {
  if (!id) return null;
  const ch = challenges.get(id);
  if (!ch) return null;
  if (ch.expiresAt <= Date.now() || ch.attempts >= MFA_MAX_ATTEMPTS) {
    challenges.delete(id);
    return null;
  }
  ch.attempts += 1;
  return ch.userId;
}

export function consumeLoginChallenge(id: string): void {
  challenges.delete(id);
}
