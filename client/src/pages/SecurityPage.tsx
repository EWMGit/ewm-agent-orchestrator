import { useEffect, useState, type FormEvent } from 'react';
import {
  Copy,
  Download,
  KeyRound,
  LogOut,
  Monitor,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Star,
} from 'lucide-react';
import { api } from '../api/client';
import type { AuthSession, SecurityOverview } from '../types';
import {
  Banner,
  Button,
  Capsule,
  Field,
  IconTile,
  PageHeader,
  Section,
  formatDateTime,
  formatRelative,
} from '../ui';

type SetupState =
  | { phase: 'idle' }
  | { phase: 'password' }
  | { phase: 'scan'; secret: string; uri: string; qr: string | null }
  | { phase: 'codes'; codes: string[] };

type Prompt = null | 'disable' | 'recovery' | 'trust';

async function makeQrDataUrl(text: string): Promise<string | null> {
  try {
    const { default: qrcode } = await import('qrcode-generator');
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createDataURL(6, 2);
  } catch {
    return null;
  }
}

function errMsg(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function isMobileDevice(name: string): boolean {
  return /iPhone|iPad|Android/i.test(name);
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');

  function download() {
    const blob = new Blob(
      [`Codici di recupero EWM Orchestrator\nGenerati il ${new Date().toLocaleString('it-IT')}\nOgni codice vale una sola volta.\n\n${text}\n`],
      { type: 'text/plain' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ewm-orchestrator-codici-recupero.txt';
    a.click();
    URL.revokeObjectURL(url);
    setSaved(true);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setSaved(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="grid gap-4 px-4 py-4">
      <Banner kind="success">
        Salva questi codici in un posto sicuro (per esempio nel portachiavi o nel gestore di password). Se perdi il
        telefono, ognuno ti fa entrare una volta. Non li mostreremo più.
      </Banner>
      <ol className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-[12px] border border-separator px-4 py-3 font-mono text-[15px] text-label tabular">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void copy()} icon={<Copy className="size-3.5" aria-hidden />}>
          {copied ? 'Copiati' : 'Copia'}
        </Button>
        <Button onClick={download} icon={<Download className="size-3.5" aria-hidden />}>
          Scarica .txt
        </Button>
      </div>
      <label className="flex items-center gap-2 text-[14px] text-label">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-4 accent-[var(--brand)]" />
        Li ho salvati in un posto sicuro
      </label>
      <div>
        <Button variant="filled" disabled={!saved} onClick={onDone}>
          Fine
        </Button>
      </div>
    </div>
  );
}

/** Modulo breve per azioni che chiedono il codice dell'app (ed eventualmente la password). */
function CodePrompt({
  title,
  withPassword,
  withDeviceName,
  allowRecovery,
  submitLabel,
  destructive,
  onSubmit,
  onCancel,
}: {
  title: string;
  withPassword?: boolean;
  withDeviceName?: boolean;
  allowRecovery?: boolean;
  submitLabel: string;
  destructive?: boolean;
  onSubmit: (v: { code: string; password: string; deviceName: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ code: code.trim(), password, deviceName: deviceName.trim() });
    } catch (err) {
      setError(errMsg(err, 'Operazione non riuscita'));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 border-t border-separator px-4 py-4">
      <p className="text-[14px] font-semibold text-label">{title}</p>
      {withPassword && (
        <Field label="Password" htmlFor="prompt-password">
          <input
            id="prompt-password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="field"
          />
        </Field>
      )}
      {withDeviceName && (
        <Field label="Nome del dispositivo" htmlFor="prompt-device" hint="Per riconoscerlo nell’elenco, es. “iPhone di Paolo”.">
          <input
            id="prompt-device"
            maxLength={80}
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            className="field"
          />
        </Field>
      )}
      <Field
        label={allowRecovery ? 'Codice dell’app o codice di recupero' : 'Codice dell’app'}
        htmlFor="prompt-code"
      >
        <input
          id="prompt-code"
          required
          autoComplete="one-time-code"
          inputMode={allowRecovery ? 'text' : 'numeric'}
          maxLength={allowRecovery ? 12 : 7}
          placeholder="123456"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="field tabular max-w-[220px]"
        />
      </Field>
      {error && <Banner kind="error">{error}</Banner>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={destructive ? 'destructive' : 'filled'} disabled={busy}>
          {busy ? 'Attendi…' : submitLabel}
        </Button>
        <Button variant="plain" onClick={onCancel} disabled={busy}>
          Annulla
        </Button>
      </div>
    </form>
  );
}

export function SecurityPage({
  onSignedOut,
  onTwoFactorChange,
}: {
  onSignedOut: () => void;
  onTwoFactorChange: (enabled: boolean) => void;
}) {
  const [data, setData] = useState<SecurityOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [setup, setSetup] = useState<SetupState>({ phase: 'idle' });
  const [prompt, setPrompt] = useState<Prompt>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Stato dei moduli di attivazione
  const [setupPassword, setSetupPassword] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const res = await api.getSecurity();
      setData(res);
      onTwoFactorChange(res.two_factor_enabled);
      setLoadError(null);
    } catch (err) {
      setLoadError(errMsg(err, 'Impossibile caricare le impostazioni di sicurezza'));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function startSetup(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.setupTwoFactor(setupPassword);
      setSetupPassword('');
      setSetupCode('');
      setSetup({ phase: 'scan', secret: res.secret, uri: res.otpauth_uri, qr: await makeQrDataUrl(res.otpauth_uri) });
    } catch (err) {
      setError(errMsg(err, 'Password non corretta'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.enableTwoFactor(setupCode.trim());
      setSetup({ phase: 'codes', codes: res.recovery_codes });
      setNotice(null);
      void load();
    } catch (err) {
      setError(errMsg(err, 'Codice non valido'));
      setSetupCode('');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(s: AuthSession) {
    setError(null);
    try {
      const res = await api.revokeSession(s.id);
      if (res.current) {
        onSignedOut();
        return;
      }
      setNotice(`Dispositivo “${s.device_name || 'senza nome'}” scollegato.`);
      void load();
    } catch (err) {
      setError(errMsg(err, 'Revoca non riuscita'));
    }
  }

  async function untrust(s: AuthSession) {
    setError(null);
    try {
      await api.untrustSession(s.id);
      setNotice(`“${s.device_name || 'Dispositivo'}” non è più fidato: scadrà come una sessione normale.`);
      void load();
    } catch (err) {
      setError(errMsg(err, 'Operazione non riuscita'));
    }
  }

  async function revokeOthers() {
    setError(null);
    try {
      const res = await api.revokeOtherSessions();
      setNotice(res.revoked ? `Scollegati ${res.revoked} altri dispositivi.` : 'Nessun altro dispositivo collegato.');
      void load();
    } catch (err) {
      setError(errMsg(err, 'Operazione non riuscita'));
    }
  }

  if (!data) {
    return (
      <>
        <PageHeader title="Sicurezza" />
        {loadError ? <Banner kind="error">{loadError}</Banner> : <p className="text-label-2">Caricamento…</p>}
      </>
    );
  }

  const current = data.sessions.find((s) => s.current);
  const others = data.sessions.filter((s) => !s.current);
  const { policy } = data;

  return (
    <>
      <PageHeader
        title="Sicurezza"
        subtitle="Verifica in due passaggi, durata delle sessioni e dispositivi fidati."
      />

      <div className="grid gap-4">
        {notice && <Banner kind="success" onClose={() => setNotice(null)}>{notice}</Banner>}
        {error && setup.phase === 'idle' && !prompt && <Banner kind="error" onClose={() => setError(null)}>{error}</Banner>}

        {/* ---------------------------------------------------------- */}
        <Section
          title="Verifica in due passaggi"
          accessory={
            data.two_factor_enabled ? (
              <Capsule tint="green" dot>Attiva</Capsule>
            ) : (
              <Capsule tint="orange" dot>Non attiva</Capsule>
            )
          }
          footer={
            data.two_factor_enabled
              ? 'Se perdi il telefono, accedi con un codice di recupero e configura di nuovo la verifica.'
              : 'Funziona con Password di iOS, Google Authenticator, 1Password, Authy e simili.'
          }
        >
          {setup.phase === 'codes' ? (
            <RecoveryCodes codes={setup.codes} onDone={() => setSetup({ phase: 'idle' })} />
          ) : data.two_factor_enabled ? (
            <>
              <div className="flex items-center gap-3 px-4 py-3">
                <IconTile tint="green"><ShieldCheck className="size-4" /></IconTile>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-label">All’accesso serve il codice dell’app</p>
                  <p className="text-[13px] text-label-2">
                    Codici di recupero rimasti: <strong className="tabular">{data.recovery_codes_remaining}</strong> su 10
                  </p>
                </div>
              </div>
              {data.recovery_codes_remaining <= 3 && (
                <div className="px-4 pb-3">
                  <Banner kind="error">Ti restano pochi codici di recupero: generane di nuovi.</Banner>
                </div>
              )}
              {prompt === 'recovery' ? (
                <CodePrompt
                  title="Nuovi codici di recupero (quelli vecchi smetteranno di funzionare)"
                  submitLabel="Genera"
                  onCancel={() => setPrompt(null)}
                  onSubmit={async ({ code }) => {
                    const res = await api.regenerateRecoveryCodes(code);
                    setPrompt(null);
                    setSetup({ phase: 'codes', codes: res.recovery_codes });
                    void load();
                  }}
                />
              ) : prompt === 'disable' ? (
                <CodePrompt
                  title="Disattiva la verifica in due passaggi"
                  withPassword
                  allowRecovery
                  destructive
                  submitLabel="Disattiva"
                  onCancel={() => setPrompt(null)}
                  onSubmit={async ({ code, password }) => {
                    await api.disableTwoFactor(password, code);
                    setPrompt(null);
                    setNotice('Verifica in due passaggi disattivata. Gli altri dispositivi sono stati scollegati.');
                    void load();
                  }}
                />
              ) : (
                <div className="flex flex-wrap gap-2 border-t border-separator px-4 py-3">
                  <Button onClick={() => setPrompt('recovery')} icon={<KeyRound className="size-3.5" aria-hidden />}>
                    Nuovi codici di recupero
                  </Button>
                  <Button variant="destructive" onClick={() => setPrompt('disable')} icon={<ShieldOff className="size-3.5" aria-hidden />}>
                    Disattiva
                  </Button>
                </div>
              )}
            </>
          ) : setup.phase === 'idle' ? (
            <div className="grid gap-3 px-4 py-4">
              <p className="text-[14px] text-label-2">
                Oltre alla password, all’accesso ti chiederemo un codice a 6 cifre generato dal telefono. Ti serve anche
                per rendere fidato un dispositivo, come il tuo iPhone.
              </p>
              <div>
                <Button variant="filled" onClick={() => { setError(null); setSetup({ phase: 'password' }); }} icon={<ShieldCheck className="size-3.5" aria-hidden />}>
                  Attiva la verifica in due passaggi
                </Button>
              </div>
            </div>
          ) : setup.phase === 'password' ? (
            <form onSubmit={startSetup} className="grid gap-3 px-4 py-4">
              <p className="text-[14px] text-label">Passo 1 di 3 · Conferma la password</p>
              <Field label="Password" htmlFor="setup-password">
                <input
                  id="setup-password"
                  type="password"
                  required
                  autoFocus
                  autoComplete="current-password"
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  className="field"
                />
              </Field>
              {error && <Banner kind="error">{error}</Banner>}
              <div className="flex gap-2">
                <Button type="submit" variant="filled" disabled={busy}>{busy ? 'Attendi…' : 'Continua'}</Button>
                <Button variant="plain" onClick={() => { setSetup({ phase: 'idle' }); setError(null); }}>Annulla</Button>
              </div>
            </form>
          ) : (
            <form onSubmit={confirmSetup} className="grid gap-4 px-4 py-4">
              <p className="text-[14px] text-label">Passo 2 di 3 · Aggiungi l’account all’app di autenticazione</p>
              <div className="flex flex-wrap items-start gap-5">
                {setup.qr && (
                  <img
                    src={setup.qr}
                    alt="Codice QR per l’app di autenticazione"
                    width={180}
                    height={180}
                    className="rounded-[12px] border border-separator bg-white p-1 [image-rendering:pixelated]"
                  />
                )}
                <div className="grid min-w-0 flex-1 gap-2 text-[13px] text-label-2">
                  <p>Inquadra il QR con l’app. Se sei sull’iPhone, tocca il pulsante qui sotto per aprire Password di iOS.</p>
                  <div>
                    <a href={setup.uri} className="inline-flex min-h-9 items-center gap-1.5 rounded-[10px] border border-separator bg-elevated px-3.5 text-[13px] font-semibold text-label hover:bg-fill">
                      <Smartphone className="size-3.5" aria-hidden /> Apri nell’app sul telefono
                    </a>
                  </div>
                  <p>Oppure inserisci a mano questa chiave:</p>
                  <code className="break-all rounded-[8px] bg-fill px-2 py-1.5 font-mono text-[13px] tracking-wider text-label select-all">
                    {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
                  </code>
                </div>
              </div>
              <Field label="Passo 3 di 3 · Codice a 6 cifre mostrato dall’app" htmlFor="setup-code">
                <input
                  id="setup-code"
                  required
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={7}
                  placeholder="123456"
                  value={setupCode}
                  onChange={(e) => setSetupCode(e.target.value)}
                  className="field tabular max-w-[220px]"
                />
              </Field>
              {error && <Banner kind="error">{error}</Banner>}
              <div className="flex gap-2">
                <Button type="submit" variant="filled" disabled={busy}>{busy ? 'Attendi…' : 'Verifica e attiva'}</Button>
                <Button variant="plain" onClick={() => { setSetup({ phase: 'idle' }); setError(null); }}>Annulla</Button>
              </div>
            </form>
          )}
        </Section>

        {/* ---------------------------------------------------------- */}
        <Section
          title="Questo dispositivo"
          footer={
            `Sessione normale: si chiude dopo ${Math.round(policy.idle_minutes / 60 * 10) / 10} ore di inattività e comunque dopo ${policy.max_hours} ore. ` +
            `Dispositivo fidato: resta collegato se lo usi almeno ogni ${policy.trusted_idle_days} giorni, fino a ${policy.trusted_max_days} giorni.`
          }
        >
          {current && (
            <div className="flex items-center gap-3 px-4 py-3">
              <IconTile tint={current.trusted ? 'green' : 'gray'}>
                {isMobileDevice(current.device_name) ? <Smartphone className="size-4" /> : <Monitor className="size-4" />}
              </IconTile>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-label">{current.device_name || 'Questo dispositivo'}</p>
                <p className="text-[13px] text-label-2">
                  {current.trusted ? 'Fidato' : 'Sessione normale'} · scade {formatDateTime(current.expires_at)}
                </p>
              </div>
              {current.trusted && <Capsule tint="green">Fidato</Capsule>}
            </div>
          )}
          {prompt === 'trust' ? (
            <CodePrompt
              title="Rendi fidato questo dispositivo"
              withDeviceName
              submitLabel="Rendi fidato"
              onCancel={() => setPrompt(null)}
              onSubmit={async ({ code, deviceName }) => {
                const res = await api.trustCurrentDevice(code, deviceName || undefined);
                setPrompt(null);
                setNotice(`Dispositivo fidato: resterà collegato fino a ${res.expires_in_days} giorni.`);
                void load();
              }}
            />
          ) : (
            current && (
              <div className="flex flex-wrap gap-2 border-t border-separator px-4 py-3">
                {current.trusted ? (
                  <Button onClick={() => void untrust(current)}>Non considerarlo più fidato</Button>
                ) : (
                  <Button
                    variant="tinted"
                    disabled={!data.two_factor_enabled}
                    title={data.two_factor_enabled ? undefined : 'Attiva prima la verifica in due passaggi'}
                    onClick={() => { setError(null); setPrompt('trust'); }}
                    icon={<Star className="size-3.5" aria-hidden />}
                  >
                    Rendi fidato
                  </Button>
                )}
                {!data.two_factor_enabled && !current.trusted && (
                  <span className="self-center text-[12px] text-label-2">Serve la verifica in due passaggi attiva.</span>
                )}
              </div>
            )
          )}
        </Section>

        {/* ---------------------------------------------------------- */}
        <Section
          title="Altri dispositivi collegati"
          accessory={
            others.length > 0 ? (
              <Button size="sm" variant="destructive" onClick={() => void revokeOthers()} icon={<LogOut className="size-3.5" aria-hidden />}>
                Scollega tutti
              </Button>
            ) : undefined
          }
        >
          {others.length === 0 ? (
            <p className="px-4 py-4 text-[14px] text-label-2">Nessun altro dispositivo collegato.</p>
          ) : (
            <ul className="divide-y divide-separator">
              {others.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <IconTile tint={s.trusted ? 'green' : 'gray'}>
                    {isMobileDevice(s.device_name) ? <Smartphone className="size-4" /> : <Monitor className="size-4" />}
                  </IconTile>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 truncate text-[14px] font-medium text-label">
                      {s.device_name || 'Dispositivo'}
                      {s.trusted && <Capsule tint="green">Fidato</Capsule>}
                    </p>
                    <p className="truncate text-[13px] text-label-2">
                      Attivo {formatRelative(s.last_seen_at)}
                      {s.ip ? ` · IP ${s.ip}` : ''} · scade {formatDateTime(s.expires_at)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {s.trusted && (
                      <Button size="sm" onClick={() => void untrust(s)}>Togli fiducia</Button>
                    )}
                    <Button size="sm" variant="destructive" onClick={() => void revoke(s)}>Scollega</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
