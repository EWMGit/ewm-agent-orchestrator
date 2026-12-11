import { useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  HardDrive,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Server,
  Sun,
  Terminal,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import type { AgentRun, LogEntry, Mission, OllamaHealth, OrchestratorStatus } from '../types';

function formatBytesGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function formatTime(iso: string | null): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function ControlRoomPage({
  status,
  ollama,
  logs,
  onPause,
  onResume,
  onRefresh,
}: {
  status: OrchestratorStatus | null;
  ollama: OllamaHealth | null;
  logs: LogEntry[];
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [selectedMissionId, setSelectedMissionId] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  async function loadRunsAndMissions() {
    try {
      const [runsRes, missionsRes] = await Promise.all([api.getRuns(25), api.getMissions()]);
      setRuns(runsRes.runs);
      setMissions(missionsRes.missions);
      if (!selectedMissionId && missionsRes.missions[0]) {
        setSelectedMissionId(missionsRes.missions[0].id);
      }
    } catch {
      // handled gracefully
    }
  }

  useEffect(() => {
    void loadRunsAndMissions();
    const timer = setInterval(() => void loadRunsAndMissions(), 12_000);
    return () => clearInterval(timer);
  }, []);

  async function handleManualTrigger() {
    if (!selectedMissionId) return;
    setBusyAction(true);
    try {
      await api.trigger(selectedMissionId);
      await onRefresh();
    } finally {
      setBusyAction(false);
    }
  }

  const res = status?.resources;
  const ramPct =
    res && res.hostTotalRamGb > 0
      ? Math.min(100, Math.round((res.hostUsedRamGb / res.hostTotalRamGb) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {/* Header & controlli immediati */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold text-white">Control Room H24</h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                status?.state === 'running'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : status?.state === 'paused'
                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    : status?.state === 'throttled' || status?.state === 'error'
                      ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                      : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status?.state === 'running' ? 'bg-emerald-400 animate-pulse' : 'bg-current'
                }`}
              />
              {status?.state?.toUpperCase() ?? 'LOADING'}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            {status?.currentAgentName
              ? `In esecuzione: ${status.currentAgentName} su "${status.currentUnitTitle}"`
              : status?.lastActivity ?? 'Connessione in corso...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {missions.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={selectedMissionId}
                onChange={(e) => setSelectedMissionId(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
              >
                {missions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <button
                onClick={handleManualTrigger}
                disabled={busyAction}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-2 text-xs font-medium text-cyan-300 transition cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5" />
                Run 1 Step
              </button>
            </div>
          )}

          {status?.paused ? (
            <button
              onClick={onResume}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-medium text-white transition cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              Riprendi H24
            </button>
          ) : (
            <button
              onClick={onPause}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 px-3.5 py-2 text-xs font-medium text-white transition cursor-pointer"
            >
              <Pause className="h-3.5 w-3.5" />
              Pausa Immediata
            </button>
          )}

          <button
            onClick={() => {
              void onRefresh();
              void loadRunsAndMissions();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs text-slate-200 transition cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 4 KPI Cards Risorse & Cap */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Profilo Fascia Oraria</span>
            {res?.profile === 'day' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-indigo-400" />
            )}
          </div>
          <div className="mt-2 text-xl font-semibold text-white">
            {res?.profile === 'day' ? 'Giorno (Conservativo)' : 'Notte (Potenza)'}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {res?.activeThreads ?? '-'} thread • ctx {res?.numCtx ?? '-'} • cooldown {res?.cooldownSec ?? '-'}s
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>RAM Host (Cap AI 26 GB)</span>
            <HardDrive className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-xl font-semibold text-white">
            {res ? `${res.hostUsedRamGb.toFixed(1)} / ${res.hostTotalRamGb.toFixed(0)} GB` : '-'}
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full ${ramPct > 80 ? 'bg-rose-500' : 'bg-emerald-500'}`}
              style={{ width: `${ramPct}%` }}
            />
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Disponibili: {res ? `${res.hostAvailableRamGb.toFixed(1)} GB` : '-'} (soglia min{' '}
            {res?.minFreeRamGb ?? '-'} GB)
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>CPU Load Average</span>
            <Cpu className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-xl font-semibold text-white">
            {res ? `${res.hostLoad1m.toFixed(2)}` : '-'}
            <span className="ml-2 text-xs font-normal text-slate-400">
              / soglia {res?.maxLoad ?? '-'}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-400">
            5m: {res ? res.hostLoad5m.toFixed(2) : '-'} • {res?.cpuCores ?? '-'} thread rilevati
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Runtime Ollama</span>
            <Server className={`h-4 w-4 ${ollama?.reachable ? 'text-emerald-400' : 'text-rose-400'}`} />
          </div>
          <div className="mt-2 text-xl font-semibold text-white">
            {ollama?.reachable ? 'Online' : 'Offline'}
          </div>
          <div className="mt-1 text-xs text-slate-400 truncate">
            {ollama?.running && ollama.running.length > 0
              ? `In RAM: ${ollama.running[0].name} (${formatBytesGb(ollama.running[0].size)})`
              : ollama?.models && ollama.models.length > 0
                ? `${ollama.models.length} modelli pronti (idle)`
                : ollama?.error || 'Nessun modello scaricato'}
          </div>
        </div>
      </div>

      {/* Live Logs & Ultimi Run */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-5 rounded-xl border border-slate-800 bg-slate-900/70 flex flex-col">
          <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
            <Terminal className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-medium text-white">Log Live Orchestrator (SSE)</h3>
          </div>
          <div className="h-80 overflow-y-auto p-3 font-mono text-[11px] space-y-1.5">
            {logs.length === 0 ? (
              <div className="text-slate-500">In attesa di eventi...</div>
            ) : (
              [...logs].reverse().map((l, idx) => (
                <div key={`${l.ts}-${idx}`} className="flex gap-2 leading-relaxed">
                  <span className="text-slate-500 shrink-0">{formatTime(l.ts)}</span>
                  <span
                    className={
                      l.level === 'error'
                        ? 'text-rose-400'
                        : l.level === 'warn'
                          ? 'text-amber-300'
                          : 'text-slate-300'
                    }
                  >
                    {l.msg}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="xl:col-span-7 rounded-xl border border-slate-800 bg-slate-900/70 flex flex-col">
          <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
            <Activity className="h-4 w-4 text-cyan-400" />
            <h3 className="text-sm font-medium text-white">Storico Run & Telemetria (tok/s)</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400 bg-slate-950/40">
                <tr>
                  <th className="px-3 py-2.5">Ora</th>
                  <th className="px-3 py-2.5">Agente</th>
                  <th className="px-3 py-2.5">Target</th>
                  <th className="px-3 py-2.5">Stato</th>
                  <th className="px-3 py-2.5 text-right">Tok/s</th>
                  <th className="px-3 py-2.5 text-right">Prefill</th>
                  <th className="px-3 py-2.5 text-right">Finding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {runs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Nessun run eseguito finora.
                    </td>
                  </tr>
                ) : (
                  runs.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-800/30">
                      <td className="px-3 py-2 text-slate-400 whitespace-nowrap">
                        {formatTime(r.started_at)}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-200 whitespace-nowrap">
                        {r.cycle_order ? `${r.cycle_order}. ` : ''}
                        {r.agent_name ?? '-'}
                      </td>
                      <td className="px-3 py-2 text-slate-300 max-w-[200px] truncate" title={r.target_label}>
                        {r.target_label}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            r.status === 'completed'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : r.status === 'running'
                                ? 'bg-cyan-500/15 text-cyan-300'
                                : r.status === 'aborted'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-emerald-300">
                        {r.tokens_per_sec > 0 ? r.tokens_per_sec.toFixed(1) : '-'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-400">
                        {r.prefill_ms > 0 ? `${(r.prefill_ms / 1000).toFixed(1)}s` : '-'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-200">
                        {r.findings_created}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
