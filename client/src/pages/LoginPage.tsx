import { useState, type FormEvent } from 'react';
import { ArrowRight, Bot, ShieldCheck } from 'lucide-react';
import { api } from '../api/client';
import type { User } from '../types';
import { IconTile } from '../ui';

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
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-5">
      {/* Bagliore morbido dietro alla scheda */}
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 h-[620px] w-[620px] -translate-x-1/2 -translate-y-[58%] rounded-full opacity-60 blur-[90px]"
        style={{
          background:
            'conic-gradient(from 200deg, color-mix(in srgb, var(--indigo) 45%, transparent), color-mix(in srgb, var(--teal) 35%, transparent), color-mix(in srgb, var(--purple) 35%, transparent), color-mix(in srgb, var(--indigo) 45%, transparent))',
        }}
      />

      <div className="relative w-full max-w-[380px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <IconTile tint="indigo" size={72}>
            <Bot className="h-10 w-10" strokeWidth={1.9} />
          </IconTile>
          <h1 className="mt-5 text-[28px] leading-tight font-bold tracking-[-0.025em] text-label">EWM Orchestrator</h1>
          <p className="mt-1 text-[15px] text-label-2">Accedi alla Control Room dei tuoi agenti.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="group-inset rows-inset">
            <div className="flex items-center gap-3 px-4">
              <label htmlFor="login-email" className="w-[76px] shrink-0 text-[15px] text-label">
                Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-w-0 flex-1 bg-transparent py-3 text-[15px] text-label outline-none"
              />
            </div>
            <div className="flex items-center gap-3 px-4">
              <label htmlFor="login-password" className="w-[76px] shrink-0 text-[15px] text-label">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Obbligatoria"
                className="min-w-0 flex-1 bg-transparent py-3 text-[15px] text-label outline-none placeholder:text-label-3"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="px-4 text-[13px]" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] text-[16px] font-semibold text-white transition hover:brightness-110 active:brightness-95 disabled:opacity-50"
            style={{ background: 'var(--blue)' }}
          >
            {loading ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />
                Verifica in corso…
              </>
            ) : (
              <>
                Accedi
                <ArrowRight className="h-[18px] w-[18px]" />
              </>
            )}
          </button>
        </form>

        <p className="mt-8 flex items-center justify-center gap-1.5 text-[12px] text-label-2">
          <ShieldCheck className="h-3.5 w-3.5" />
          Sessione protetta con cookie HTTP-only sulla rete privata Coolify.
        </p>
      </div>
    </div>
  );
}
