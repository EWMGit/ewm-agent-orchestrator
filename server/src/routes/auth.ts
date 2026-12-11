import { Router } from 'express';
import { z } from 'zod';
import {
  clearSessionCookie,
  createSessionToken,
  requireAuth,
  setSessionCookie,
  verifyPassword,
} from '../auth/session.js';
import { getPool } from '../db/pool.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email o password non validi' });
    return;
  }

  const db = getPool();
  const result = await db.query<{
    id: string;
    email: string;
    password_hash: string;
    role: string;
  }>('SELECT id, email, password_hash, role FROM users WHERE email = $1', [
    parsed.data.email.toLowerCase(),
  ]);

  const user = result.rows[0];
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Credenziali non valide' });
    return;
  }

  const token = createSessionToken(user);
  setSessionCookie(res, token);
  res.json({ user: { id: user.id, email: user.email, role: user.role } });
});

authRouter.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({
    user: {
      id: req.user!.uid,
      email: req.user!.email,
      role: req.user!.role,
    },
  });
});
