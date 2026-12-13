/**
 * Accesso di emergenza: disattiva il 2FA di un utente e chiude tutte le sue sessioni.
 * Da lanciare dentro il container (terminale di Coolify):
 *   node server/dist/scripts/reset-2fa.js admin@ecowastemanagement.it
 * Dopo l'accesso con la sola password, riattiva subito il 2FA dalla pagina Sicurezza.
 */
import { closePool, getPool } from '../db/pool.js';

async function main(): Promise<void> {
  const email = (process.argv[2] ?? '').trim().toLowerCase();
  if (!email) {
    console.error('Uso: node server/dist/scripts/reset-2fa.js <email>');
    process.exit(2);
  }
  const db = getPool();
  const user = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  const id = user.rows[0]?.id;
  if (!id) {
    console.error(`Nessun utente con email ${email}`);
    process.exit(1);
  }
  await db.query(
    `UPDATE users SET totp_secret_enc = NULL, totp_pending_enc = NULL, totp_pending_created_at = NULL,
            totp_enabled_at = NULL, totp_last_step = NULL
     WHERE id = $1`,
    [id]
  );
  await db.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [id]);
  const s = await db.query(
    'UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
    [id]
  );
  console.log(`2FA disattivato per ${email}. Sessioni chiuse: ${s.rowCount ?? 0}. Accedi con la password e riattivalo.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => void closePool());
