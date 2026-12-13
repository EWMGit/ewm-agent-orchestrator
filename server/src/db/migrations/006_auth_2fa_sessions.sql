-- Migration 006: 2FA (TOTP), codici di recupero, sessioni lato server con scadenza e dispositivi fidati.
-- Dopo questa migration i vecchi cookie firmati non sono piu validi: tutti dovranno accedere di nuovo una volta.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT,
  ADD COLUMN IF NOT EXISTS totp_pending_enc TEXT,
  ADD COLUMN IF NOT EXISTS totp_pending_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;

-- Codici di recupero monouso (salvati solo come hash SHA-256)
CREATE TABLE IF NOT EXISTS user_recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_recovery_codes_user ON user_recovery_codes (user_id);

-- Sessioni: il cookie contiene un token casuale, qui ne teniamo solo l'hash.
-- Una sessione scade per inattivita (last_seen_at + idle_timeout_sec) o alla scadenza assoluta.
CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  trusted BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
  device_name TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  idle_timeout_sec INTEGER NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id) WHERE revoked_at IS NULL;
