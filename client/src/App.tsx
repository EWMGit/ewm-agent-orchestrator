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
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-400 text-sm">
        Inizializzazione Control Room...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLogin={(u) => setUser(u)} />;
  }

  const navItems: Array<{ id: Tab; label: string; icon: typeof Activity }> = [
    { id: 'control', label: 'Control Room', icon: Activity },
    { id: 'orchestrator', label: 'AI Orchestrator', icon: Sparkles },
    { id: 'findings', label: 'Triage Finding', icon: ShieldAlert },
    { id: 'agents', label: 'Subagenti (0→5)', icon: Bot },
    { id: 'missions', label: 'Missioni & Cap', icon: FolderGit2 },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Topbar */}
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/90 backdrop-blur px-4 lg:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white leading-tight">
              EWM Agent Orchestrator
            </div>
            <div className="text-[10px] text-slate-400">
              {status?.resources.activeModel ?? 'gemma4:26b'} • Cap 26 GB RAM
            </div>
          </div>
        </div>

        <nav className="hidden md:flex items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5">
          {status && (
            <button
              onClick={status.paused ? handleResume : handlePause}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                status.paused
                  ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25'
              }`}
              title={status.paused ? 'Riprendi loop H24' : 'Ferma immediatamente inferenza e coda'}
            >
              {status.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{status.paused ? 'In Pausa' : 'Attivo'}</span>
            </button>
          )}
          <span className="hidden xl:inline text-xs text-slate-400">{user.email}</span>
          <button
            onClick={handleLogout}
            className="rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 p-1.5 text-slate-400 hover:text-white cursor-pointer"
            title="Esci"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Mobile Nav */}
      <div className="flex md:hidden border-b border-slate-800 bg-slate-900/60 px-2 py-1.5 gap-1 overflow-x-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap ${
                active ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-400'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 lg:px-6 py-6">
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
    </div>
  );
}
