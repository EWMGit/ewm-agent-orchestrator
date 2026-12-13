import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../api/client';
import type { User } from '../types';
import { Banner, Brand, Button, Switch } from '../ui';

/** Nome proposto per il dispositivo, es. "iPhone (app)". */
function guessDeviceName(): string {
  const ua = navigator.userAgent;
  let device = 'Questo dispositivo';
  if (/iPhone/i.test(ua)) device = 'iPhone';
  else if (/iPad/i.test(ua)) device = 'iPad';
  else if (/Android/i.test(ua)) device = 'Android';
  else if (/Macintosh/i.test(ua)) device = 'Mac';
  else if (/Windows/i.test(ua)) device = 'PC Windows';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone ? `${device} (app)` : device;
}

function Spinner({ label }: { label: string }) {
  return (
    <>
      <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />
      {label}
    </>
  );
}

export function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [email, setEmail] = useState('admin@ecowastemanagement.it');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [remember, setRemember] = useState(false);
  const [deviceName, setDeviceName] = useState(guessDeviceName);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handlePassword(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(email, password);
      if (res.mfa_required) {
        setStep('code');
        setCode('');
        setPassword('');
      } else if (res.user) {
        onLogin(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accesso fallito');
    } finally {
      setLoading(false);
    }
  }

  async function handleCode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { user } = await api.loginSecondFactor(code.trim(), remember, remember ? deviceName.trim() : undefined);
      onLogin(user);
    } catch (err) {
      if (err instanceof ApiError && err.restart) {
        setStep('password');
      }
      setError(err instanceof Error ? err.message : 'Verifica fallita');
      setCode('');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-layout">
      <div className="login-card group-inset">
        <Brand />

        {step === 'password' ? (
          <>
            <div className="mt-7 border-t border-separator pt-6">
              <h1 className="text-[30px] leading-tight font-bold tracking-[-0.05em] text-label">Accedi</h1>
              <p className="mt-1.5 text-label-2">Usa il tuo account per aprire la Control Room.</p>
            </div>

            <form onSubmit={handlePassword} className="mt-6 grid gap-4">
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
                  <Spinner label="Verifica in corso…" />
                ) : (
                  <>
                    Accedi
                    <ArrowRight className="size-[17px]" aria-hidden />
                  </>
                )}
              </Button>
            </form>
          </>
        ) : (
          <>
            <div className="mt-7 border-t border-separator pt-6">
              <h1 className="text-[30px] leading-tight font-bold tracking-[-0.05em] text-label">Verifica in due passaggi</h1>
              <p className="mt-1.5 text-label-2">
                {useRecovery
                  ? 'Inserisci uno dei codici di recupero che hai salvato. Ogni codice vale una sola volta.'
                  : 'Inserisci il codice a 6 cifre che vedi nella tua app di autenticazione.'}
              </p>
            </div>

            <form onSubmit={handleCode} className="mt-6 grid gap-4">
              <div className="grid gap-1.5">
                <label htmlFor="login-code" className="text-[13px] font-semibold text-label">
                  {useRecovery ? 'Codice di recupero' : 'Codice'}
                </label>
                <input
                  id="login-code"
                  key={useRecovery ? 'recovery' : 'totp'}
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  inputMode={useRecovery ? 'text' : 'numeric'}
                  pattern={useRecovery ? undefined : '[0-9 ]{6,7}'}
                  maxLength={useRecovery ? 12 : 7}
                  placeholder={useRecovery ? 'XXXXX-XXXXX' : '123456'}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="field tabular text-center text-[20px] tracking-[0.2em]"
                />
              </div>

              <div className="grid gap-2 rounded-[12px] border border-separator px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[14px] text-label">Ricorda questo dispositivo</span>
                  <Switch checked={remember} onChange={setRemember} label="Ricorda questo dispositivo" />
                </div>
                <p className="text-[12px] text-label-2">
                  Resta collegato a lungo senza chiedere di nuovo il codice. Usalo solo sui tuoi dispositivi personali;
                  puoi revocarlo in qualsiasi momento da Sicurezza.
                </p>
                {remember && (
                  <input
                    aria-label="Nome del dispositivo"
                    value={deviceName}
                    maxLength={80}
                    onChange={(e) => setDeviceName(e.target.value)}
                    className="field"
                  />
                )}
              </div>

              {error && <Banner kind="error">{error}</Banner>}

              <Button type="submit" variant="filled" size="lg" disabled={loading} className="mt-1 w-full">
                {loading ? (
                  <Spinner label="Verifica in corso…" />
                ) : (
                  <>
                    Conferma
                    <ArrowRight className="size-[17px]" aria-hidden />
                  </>
                )}
              </Button>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  variant="plain"
                  size="sm"
                  onClick={() => {
                    setStep('password');
                    setError(null);
                  }}
                  icon={<ArrowLeft className="size-3.5" aria-hidden />}
                >
                  Indietro
                </Button>
                <Button
                  variant="plain"
                  size="sm"
                  onClick={() => {
                    setUseRecovery((v) => !v);
                    setCode('');
                    setError(null);
                  }}
                  icon={<KeyRound className="size-3.5" aria-hidden />}
                >
                  {useRecovery ? 'Usa il codice dell’app' : 'Usa un codice di recupero'}
                </Button>
              </div>
            </form>
          </>
        )}

        <p className="mt-6 flex items-start gap-2 text-[12px] text-label-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
          Sessione protetta con cookie HTTP-only e scadenza automatica.
        </p>
      </div>
    </main>
  );
}
