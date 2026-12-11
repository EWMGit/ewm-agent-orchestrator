import { useState, type FormEvent } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { api } from '../api/client';
import type { User } from '../types';
import { Banner, Brand, Button } from '../ui';

export function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  const [email, setEmail] = useState('admin@ecowastemanagement.it');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { user } = await api.login(email, password);
      onLogin(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accesso fallito');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-layout">
      <div className="login-card group-inset">
        <Brand />
        <div className="mt-7 border-t border-separator pt-6">
          <h1 className="text-[30px] leading-tight font-bold tracking-[-0.05em] text-label">Accedi</h1>
          <p className="mt-1.5 text-label-2">Usa il tuo account per aprire la Control Room.</p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 grid gap-4">
          <div className="grid gap-1.5">
            <label htmlFor="login-email" className="text-[13px] font-semibold text-label">Email</label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="field"
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="login-password" className="text-[13px] font-semibold text-label">Password</label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Obbligatoria"
              className="field"
            />
          </div>

          {error && <Banner kind="error">{error}</Banner>}

          <Button type="submit" variant="filled" size="lg" disabled={loading} className="mt-1 w-full">
            {loading ? (
              <>
                <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />
                Verifica in corso…
              </>
            ) : (
              <>
                Accedi
                <ArrowRight className="size-[17px]" aria-hidden />
              </>
            )}
          </Button>
        </form>

        <p className="mt-6 flex items-start gap-2 text-[12px] text-label-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
          Sessione protetta con cookie HTTP-only sulla rete privata Coolify.
        </p>
      </div>
    </main>
  );
}
