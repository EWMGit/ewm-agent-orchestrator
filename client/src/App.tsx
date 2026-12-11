import { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  FolderGit2,
  LogOut,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { api } from './api/client';
import { AgentsPage } from './pages/AgentsPage';
import { ControlRoomPage } from './pages/ControlRoomPage';
import { FindingsPage } from './pages/FindingsPage';
import { LoginPage } from './pages/LoginPage';
import { MissionsPage } from './pages/MissionsPage';
import { OrchestratorPage } from './pages/OrchestratorPage';
import type { LogEntry, OllamaHealth, OrchestratorStatus, User } from './types';
import { IconTile, cx, stateMeta, type Tint } from './ui';

type Tab = 'control' | 'orchestrator' | 'findings' | 'agents' | 'missions';


export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<Tab>('control');

  const [status, setStatus] = useState<OrchestratorStatus | null>(null);
  const [ollama, setOllama] = useState<OllamaHealth | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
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
    void refreshStatus();

    const es = new EventSource('/api/control/events', { withCredentials: true });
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

    const poll = setInterval(() => void refreshStatus(), 25_000);
    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [user]);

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
    await api.logout();
    setUser(null);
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

  const navItems: Array<{ id: Tab; label: string; short: string; icon: typeof Activity; tint: Tint }> = [
    { id: 'control', label: 'Control Room', short: 'Controllo', icon: Activity, tint: 'blue' },
    { id: 'orchestrator', label: 'AI Orchestrator', short: 'Orchestrator', icon: Sparkles, tint: 'purple' },
    { id: 'findings', label: 'Triage finding', short: 'Finding', icon: ShieldAlert, tint: 'red' },
    { id: 'agents', label: 'Subagenti', short: 'Agenti', icon: Bot, tint: 'indigo' },
    { id: 'missions', label: 'Missioni e limiti', short: 'Missioni', icon: FolderGit2, tint: 'teal' },
  ];

  const meta = status ? stateMeta[status.state] : null;

  return (
    <div className="min-h-screen md:pl-[248px]">
      {/* Sidebar (desktop) */}
      <aside className="material-sidebar fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col border-r border-separator md:flex">
        <div className="flex items-center gap-3 px-5 pt-6 pb-5">
          <IconTile tint="indigo" size={34}>
            <Bot className="h-[19px] w-[19px]" strokeWidth={2.2} />
          </IconTile>
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold tracking-[-0.01em] text-label">EWM Orchestrator</div>
            <div className="truncate text-[12px] text-label-2">{status?.resources.activeModel ?? 'gemma4:26b'}</div>
          </div>
        </div>

        <nav aria-label="Sezioni" className="flex flex-col gap-0.5 px-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'flex h-9 cursor-pointer items-center gap-2.5 rounded-[8px] px-2 text-left text-[14px] transition-colors',
                  active ? 'bg-fill-strong font-medium text-label' : 'text-label hover:bg-fill'
                )}
              >
                <IconTile tint={item.tint} size={24}>
                  <Icon className="h-[14px] w-[14px]" strokeWidth={2.3} />
                </IconTile>
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto px-3 pb-4">
          {status && meta && (
            <div className="mb-3 rounded-[12px] bg-elevated/70 p-3 shadow-[var(--shadow-card)]">
              <div className="flex items-center gap-2 text-[13px]">
                <span
                  className={cx('h-2 w-2 rounded-full', status.state === 'running' && 'live-dot')}
                  style={{ background: `var(--${meta.tint})` }}
                />
                <span className="font-medium text-label">{meta.label}</span>
              </div>
              <div className="mt-0.5 truncate text-[12px] text-label-2">
                {status.currentAgentName ?? status.currentMissionName ?? 'Loop H24'}
              </div>
              <button
                type="button"
                onClick={status.paused ? handleResume : handlePause}
                title={status.paused ? 'Riprendi loop H24' : 'Ferma immediatamente inferenza e coda'}
                className="mt-2.5 inline-flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] text-[13px] font-medium transition hover:brightness-105"
                style={
                  status.paused
                    ? { background: 'var(--green)', color: '#fff' }
                    : { background: 'color-mix(in srgb, var(--orange) 15%, transparent)', color: 'var(--orange)' }
                }
              >
                {status.paused ? <Play className="h-3.5 w-3.5" fill="currentColor" /> : <Pause className="h-3.5 w-3.5" fill="currentColor" />}
                {status.paused ? 'Riprendi' : 'Metti in pausa'}
              </button>
            </div>
          )}

          <div className="flex items-center gap-2.5 rounded-[10px] px-2 py-1.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#a1a1a6] to-[#7c7c80] text-[12px] font-semibold text-white">
              {user.email.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-label-2">{user.email}</span>
            <button
              type="button"
              onClick={handleLogout}
              title="Esci"
              aria-label="Esci"
              className="cursor-pointer rounded-full p-1.5 text-label-2 transition hover:bg-fill hover:text-label"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Barra superiore (mobile) */}
      <header className="material-toolbar sticky top-0 z-30 flex h-12 items-center justify-between gap-3 border-b border-separator px-4 md:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <IconTile tint="indigo" size={26}>
            <Bot className="h-[15px] w-[15px]" strokeWidth={2.3} />
          </IconTile>
          <span className="truncate text-[15px] font-semibold text-label">EWM Orchestrator</span>
        </div>
        <div className="flex items-center gap-1">
          {status && (
            <button
              type="button"
              onClick={status.paused ? handleResume : handlePause}
              aria-label={status.paused ? 'Riprendi loop H24' : 'Metti in pausa'}
              className="cursor-pointer rounded-full p-2"
              style={{ color: status.paused ? 'var(--green)' : 'var(--orange)' }}
            >
              {status.paused ? <Play className="h-[18px] w-[18px]" fill="currentColor" /> : <Pause className="h-[18px] w-[18px]" fill="currentColor" />}
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Esci"
            className="cursor-pointer rounded-full p-2 text-label-2"
          >
            <LogOut className="h-[18px] w-[18px]" />
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1180px] px-4 pt-6 pb-28 sm:px-6 md:px-10 md:pt-10 md:pb-16">
        {tab === 'control' && (
          <ControlRoomPage
            status={status}
            ollama={ollama}
            logs={logs}
            onPause={handlePause}
            onResume={handleResume}
            onRefresh={refreshStatus}
          />
        )}
        {tab === 'orchestrator' && <OrchestratorPage />}
        {tab === 'findings' && <FindingsPage />}
        {tab === 'agents' && <AgentsPage />}
        {tab === 'missions' && <MissionsPage />}
      </main>

      {/* Tab bar (mobile) */}
      <nav
        aria-label="Sezioni"
        className="material-toolbar fixed inset-x-0 bottom-0 z-30 flex border-t border-separator pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className="flex flex-1 cursor-pointer flex-col items-center gap-0.5 pt-2 pb-1.5 text-[10px] font-medium"
              style={{ color: active ? 'var(--blue)' : 'var(--gray)' }}
            >
              <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.3 : 1.8} />
              {item.short}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
