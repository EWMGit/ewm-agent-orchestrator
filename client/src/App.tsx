import { useEffect, useState } from 'react';
import {
  Activity,
  BriefcaseBusiness,
  Bot,
  Cpu,
  Download,
  FolderGit2,
  KeyRound,
  LogOut,
  Pause,
  Play,
  Server,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { api, AUTH_EXPIRED_EVENT, getActiveNodeId, setActiveNodeId } from './api/client';
import { CommercialPage } from './pages/CommercialPage';
import { AgentsPage } from './pages/AgentsPage';
import { ControlRoomPage } from './pages/ControlRoomPage';
import { FindingsPage } from './pages/FindingsPage';
import { LoginPage } from './pages/LoginPage';
import { MissionsPage } from './pages/MissionsPage';
import { NodesPage } from './pages/NodesPage';
import { OrchestratorPage } from './pages/OrchestratorPage';
import { SecurityPage } from './pages/SecurityPage';
import type { LogEntry, OllamaHealth, OrchestratorStatus, User } from './types';

type NodeOption = { id: string; name: string; section: string; enabled: boolean };
import { Banner, Brand, Button, Capsule, stateMeta } from './ui';
import { useInstallPrompt } from './useInstallPrompt';

type Tab = 'commercial' | 'control' | 'orchestrator' | 'findings' | 'agents' | 'missions' | 'nodes' | 'security';

const navItems: Array<{ id: Tab; label: string; short: string; icon: typeof Activity; desktopOnly?: boolean }> = [
  { id: 'control', label: 'Control Room', short: 'Controllo', icon: Activity },
  { id: 'orchestrator', label: 'AI Orchestrator', short: 'Orchestrator', icon: Sparkles },
  { id: 'findings', label: 'Triage finding', short: 'Finding', icon: ShieldAlert },
  { id: 'agents', label: 'Subagenti', short: 'Agenti', icon: Bot },
  { id: 'missions', label: 'Missioni e limiti', short: 'Missioni', icon: FolderGit2 },
  { id: 'commercial', label: 'Commerciale', short: 'Commerciale', icon: BriefcaseBusiness },
  { id: 'nodes', label: 'Server & Sezioni', short: 'Server', icon: Server, desktopOnly: true },
  // Su mobile la barra in basso ha 5 posti: Sicurezza si apre dall'icona chiave in alto
  { id: 'security', label: 'Sicurezza', short: 'Sicurezza', icon: KeyRound, desktopOnly: true },
];

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<Tab>('control');

  const [status, setStatus] = useState<OrchestratorStatus | null>(null);
  const [ollama, setOllama] = useState<OllamaHealth | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [nodes, setNodes] = useState<NodeOption[]>([]);
  const [activeNodeId, setActiveNodeIdState] = useState<string | null>(() => getActiveNodeId());
  const { canInstall, install } = useInstallPrompt();

  function selectNode(id: string | null) {
    setTab(nodes.some(n => n.id === id && n.section === 'commerciale') ? 'commercial' : 'control');
    setActiveNodeId(id);
    setActiveNodeIdState(id);
    setStatus(null);
    setOllama(null);
    setLogs([]);
  }

  async function refreshNodes() {
    try {
      const res = await api.getNodes();
      setNodes(res.nodes);
      // Se il nodo selezionato è stato eliminato o disabilitato, torna al locale
      const current = getActiveNodeId();
      if (current && !res.nodes.some((n) => n.id === current && n.enabled)) {
        selectNode(null);
      }
    } catch {
      // handled silently
    }
  }

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  // Sessione scaduta o revocata da un altro dispositivo: torna al login
  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setTab('control');
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, []);

  async function refreshStatus() {
    try {
      const res = await api.getStatus();
      setStatus(res.status);
      setOllama(res.ollama);
      setLogs(res.recentLogs);
    } catch {
      // handled silently
    }
  }

  useEffect(() => {
    if (!user) return;
    void refreshNodes();
  }, [user, tab]);

  useEffect(() => {
    if (!user) return;
    void refreshStatus();

    let es: EventSource | null = null;
    if (!activeNodeId) {
      es = new EventSource('/api/control/events', { withCredentials: true });
      es.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data) as { type: string; payload: unknown };
          if (parsed.type === 'status') {
            setStatus(parsed.payload as OrchestratorStatus);
          } else if (parsed.type === 'log') {
            setLogs((prev) => [...prev.slice(-120), parsed.payload as LogEntry]);
          }
        } catch {
          // ignore malformed frames
        }
      };
    }

    const poll = setInterval(() => void refreshStatus(), activeNodeId ? 10_000 : 25_000);
    return () => {
      es?.close();
      clearInterval(poll);
    };
  }, [user, activeNodeId]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);

  async function handlePause() {
    const res = await api.pause();
    setStatus(res.status);
  }

  async function handleResume() {
    const res = await api.resume();
    setStatus(res.status);
  }

  async function handleLogout() {
    await api.logout().catch(() => undefined);
    setUser(null);
    setTab('control');
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 text-[14px] text-label-2">
        <span className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-fill-strong border-t-label-2" aria-hidden />
        Inizializzazione Control Room…
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLogin={(u) => setUser(u)} />;
  }

  const commercial = nodes.some(n => n.id === activeNodeId && n.enabled && n.section === 'commerciale');
  const menu = navItems.filter(n => commercial
    ? ['control', 'commercial', 'nodes', 'security'].includes(n.id)
    : n.id !== 'commercial');
  const meta = status ? stateMeta[status.state] : null;

  return (
    <div className="workspace">
      <a href="#main-content" className="skip-link">Vai al contenuto</a>

      <aside className="workspace-sidebar">
        <div className="sidebar-brand"><Brand /></div>

        <nav aria-label="Sezioni" className="sidebar-nav">
          {menu.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-current={tab === id ? 'page' : undefined}
              className="sidebar-link"
            >
              <Icon className="size-[18px] shrink-0" strokeWidth={1.8} aria-hidden />
              {label}
            </button>
          ))}
        </nav>

        {canInstall && (
          <div className="sidebar-install mt-auto">
            <Button
              variant="gray"
              className="w-full"
              onClick={() => void install()}
              icon={<Download className="size-3.5" aria-hidden />}
            >
              Installa l’app
            </Button>
          </div>
        )}

        {status && meta && (
          <div className={canInstall ? 'sidebar-runtime !mt-0' : 'sidebar-runtime'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-label">Loop H24</span>
              <Capsule tint={meta.tint} dot live={status.state === 'running'}>{meta.label}</Capsule>
            </div>
            <p className="mt-1 truncate text-[12px] text-label-2">
              {status.currentAgentName ?? status.currentMissionName ?? status.resources.activeModel}
            </p>
            <Button
              variant={status.paused ? 'filled' : 'tinted'}
              tint={status.paused ? 'green' : 'orange'}
              onClick={status.paused ? handleResume : handlePause}
              title={status.paused ? 'Riprendi loop H24' : 'Ferma immediatamente inferenza e coda'}
              className="mt-3 w-full"
              icon={status.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            >
              {status.paused ? 'Riprendi' : 'Metti in pausa'}
            </Button>
          </div>
        )}
      </aside>

      <header className="workspace-topbar">
        <div className="workspace-topbar-inner">
          <div className="mobile-brand"><Brand /></div>
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <label className="flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[12px] text-label-2 ring-1 ring-inset ring-black/5 dark:ring-white/10">
              <Server className="size-3.5 shrink-0 text-brand" aria-hidden />
              <span className="sr-only">Squadra / Server attivo</span>
              <select
                value={activeNodeId ?? ''}
                onChange={(e) => selectNode(e.target.value || null)}
                className="cursor-pointer bg-transparent font-semibold text-label outline-none max-w-[200px] truncate"
                title="Cambia squadra / server gestito nella console"
              >
                <option value="">Coding (Locale)</option>
                {nodes
                  .filter((n) => n.enabled)
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name} ({n.section})
                    </option>
                  ))}
              </select>
            </label>
            <div className="workspace-model">
              <Cpu className="size-4 shrink-0 text-brand" aria-hidden />
              <span>Modello</span>
              <strong className="truncate text-label">{status?.resources.activeModel ?? 'gemma4:26b'}</strong>
            </div>
          </div>
          <div className="topbar-actions">
            {canInstall && (
              <button
                type="button"
                onClick={() => void install()}
                aria-label="Installa l’app"
                title="Installa l’app"
                className="toolbar-icon mobile-loop"
              >
                <Download className="size-[18px]" aria-hidden />
              </button>
            )}
            {status && (
              <button
                type="button"
                onClick={status.paused ? handleResume : handlePause}
                aria-label={status.paused ? 'Riprendi loop H24' : 'Metti in pausa'}
                className="toolbar-icon mobile-loop"
                style={{ color: status.paused ? 'var(--green)' : 'var(--orange)' }}
              >
                {status.paused ? <Play className="size-[18px]" /> : <Pause className="size-[18px]" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('security')}
              aria-label="Sicurezza"
              title="Sicurezza"
              className="toolbar-icon mobile-loop"
              style={tab === 'security' ? { color: 'var(--brand)' } : undefined}
            >
              <KeyRound className="size-[18px]" aria-hidden />
            </button>
            <div className="account-pill">
              <span className="account-avatar" aria-hidden>{user.email.slice(0, 1).toUpperCase()}</span>
              <span className="account-email truncate" title={user.email}>{user.email}</span>
              <button type="button" onClick={handleLogout} title="Esci" aria-label="Esci" className="toolbar-icon">
                <LogOut className="size-[17px]" aria-hidden />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="workspace-content">
        {user.two_factor_enabled === false && tab !== 'security' && (
          <div className="mb-4">
            <Banner kind="error">
              La verifica in due passaggi non è attiva.{' '}
              <button type="button" className="cursor-pointer font-semibold text-brand underline" onClick={() => setTab('security')}>
                Attivala ora
              </button>
            </Banner>
          </div>
        )}
        {tab === 'control' && (
          <ControlRoomPage
            commercial={commercial}
            key={activeNodeId ?? 'local'}
            status={status}
            ollama={ollama}
            logs={logs}
            onPause={handlePause}
            onResume={handleResume}
            onRefresh={refreshStatus}
          />
        )}
        {tab === 'orchestrator' && <OrchestratorPage key={activeNodeId ?? 'local'} />}
        {tab === 'findings' && <FindingsPage key={activeNodeId ?? 'local'} />}
        {tab === 'agents' && <AgentsPage key={activeNodeId ?? 'local'} />}
        {tab === 'missions' && <MissionsPage key={activeNodeId ?? 'local'} />}
        {commercial && tab === 'commercial' && <CommercialPage key={activeNodeId} />}
        {tab === 'nodes' && <NodesPage localStatus={status} />}
        {tab === 'security' && (
          <SecurityPage
            onSignedOut={() => {
              setUser(null);
              setTab('control');
            }}
            onTwoFactorChange={(enabled) =>
              setUser((u) => (u && u.two_factor_enabled !== enabled ? { ...u, two_factor_enabled: enabled } : u))
            }
          />
        )}
      </main>

      <nav aria-label="Sezioni" className="mobile-nav">
        {menu.filter((n) => !n.desktopOnly).map(({ id, label, short, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
            className="mobile-nav-link"
            aria-label={label}
          >
            <span className="mobile-nav-icon"><Icon className="size-5" strokeWidth={1.8} aria-hidden /></span>
            {short}
          </button>
        ))}
      </nav>
    </div>
  );
}
