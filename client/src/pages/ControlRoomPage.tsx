import { useEffect, useState } from 'react';
import { Moon, Pause, Play, RefreshCw, Sun, Zap } from 'lucide-react';
import { api } from '../api/client';
import type { AgentRun, LogEntry, Mission, OllamaHealth, OrchestratorStatus } from '../types';
import {
  Button,
  Capsule,
  EmptyState,
  PageHeader,
  Section,
  formatTime,
  tintVar,
  type Tint,
} from '../ui';

function formatBytesGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

const runStatus: Record<AgentRun['status'], { label: string; tint: Tint }> = {
  completed: { label: 'Completato', tint: 'green' },
  running: { label: 'In corso', tint: 'blue' },
  aborted: { label: 'Interrotto', tint: 'orange' },
  failed: { label: 'Fallito', tint: 'red' },
};

/* ------------------------------------------------------------------ */
/* Anelli di attività                                                  */
/* ------------------------------------------------------------------ */

type RingSpec = { pct: number; tint: Tint };

function ActivityRings({ rings, children }: { rings: RingSpec[]; children?: React.ReactNode }) {
  const size = 216;
  const stroke = 20;
  const gap = 3;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        {rings.map((ring, i) => {
          const r = size / 2 - stroke / 2 - i * (stroke + gap);
          const c = 2 * Math.PI * r;
          const pct = Math.max(0, Math.min(1, ring.pct));
          const color = tintVar[ring.tint];
          return (
            <g key={i}>
              <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                strokeWidth={stroke}
                style={{ stroke: `color-mix(in srgb, ${color} 18%, transparent)` }}
              />
              <circle
                className="ring-progress"
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={c * (1 - Math.max(pct, 0.004))}
                style={
                  {
                    stroke: color,
                    transition: 'stroke-dashoffset 0.8s cubic-bezier(0.22, 1, 0.36, 1)',
                    '--ring-length': `${c}px`,
                  } as React.CSSProperties
                }
              />
            </g>
          );
        })}
      </svg>
      {children && <div className="absolute inset-0 flex items-center justify-center">{children}</div>}
    </div>
  );
}

function RingLegend({
  tint,
  label,
  value,
  unit,
  detail,
}: {
  tint: Tint;
  label: string;
  value: string;
  unit?: string;
  detail: string;
}) {
  return (
    <div>
      <div className="text-[14px] font-medium text-label">{label}</div>
      <div className="mt-0.5 flex items-baseline gap-1 tabular" style={{ color: tintVar[tint] }}>
        <span className="text-[30px] leading-none font-semibold tracking-[-0.02em]">{value}</span>
        {unit && <span className="text-[17px] font-semibold">{unit}</span>}
      </div>
      <div className="mt-1 text-[13px] text-label-2">{detail}</div>
    </div>
  );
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
  const loadPct = res && res.maxLoad > 0 ? Math.min(100, Math.round((res.hostLoad1m / res.maxLoad) * 100)) : 0;

  const speeds = runs.filter((r) => r.tokens_per_sec > 0).map((r) => r.tokens_per_sec);
  const lastSpeed = speeds[0] ?? 0;
  const bestSpeed = speeds.length ? Math.max(...speeds) : 0;
  const speedPct = bestSpeed > 0 ? Math.round((lastSpeed / bestSpeed) * 100) : 0;

  const ramTint: Tint = ramPct > 80 ? 'red' : 'purple';

  return (
    <div className="space-y-8">
      <PageHeader
        title="Control Room"
        subtitle={
          status?.currentAgentName
            ? `In esecuzione: ${status.currentAgentName} su “${status.currentUnitTitle}”`
            : (status?.lastActivity ?? 'Connessione in corso…')
        }
        actions={
          <>
            <Button
              variant="plain"
              aria-label="Aggiorna"
              title="Aggiorna"
              icon={<RefreshCw className="h-4 w-4" />}
              onClick={() => {
                void onRefresh();
                void loadRunsAndMissions();
              }}
            />
            {status?.paused ? (
              <Button variant="filled" tint="green" icon={<Play className="h-3.5 w-3.5" fill="currentColor" />} onClick={onResume}>
                Riprendi H24
              </Button>
            ) : (
              <Button variant="tinted" tint="orange" icon={<Pause className="h-3.5 w-3.5" fill="currentColor" />} onClick={onPause}>
                Pausa immediata
              </Button>
            )}
          </>
        }
      />

      {/* Hero: anelli di attività */}
      <div className="group-inset">
        <div className="flex flex-col items-center gap-8 p-6 sm:p-8 lg:flex-row lg:items-center lg:gap-12">
          <ActivityRings
            rings={[
              { pct: ramPct / 100, tint: ramTint },
              { pct: loadPct / 100, tint: 'green' },
              { pct: speedPct / 100, tint: 'teal' },
            ]}
          />

          <div className="grid w-full flex-1 grid-cols-1 gap-6 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            <RingLegend
              tint={ramTint}
              label="Memoria"
              value={res ? res.hostUsedRamGb.toFixed(1) : '–'}
              unit={res ? `/ ${res.hostTotalRamGb.toFixed(0)} GB` : undefined}
              detail={
                res
                  ? `${res.hostAvailableRamGb.toFixed(1)} GB liberi, minimo ${res.minFreeRamGb} GB`
                  : 'In attesa dei dati'
              }
            />
            <RingLegend
              tint="green"
              label="Carico CPU"
              value={res ? res.hostLoad1m.toFixed(2) : '–'}
              unit={res ? `/ ${res.maxLoad}` : undefined}
              detail={res ? `${res.hostLoad5m.toFixed(2)} negli ultimi 5 minuti, ${res.cpuCores} thread` : 'In attesa dei dati'}
            />
            <RingLegend
              tint="teal"
              label="Velocità"
              value={lastSpeed > 0 ? lastSpeed.toFixed(1) : '–'}
              unit={lastSpeed > 0 ? 'tok/s' : undefined}
              detail={bestSpeed > 0 ? `Ultimo run, il migliore recente è ${bestSpeed.toFixed(1)}` : 'Nessun run misurato'}
            />
          </div>
        </div>

        {status?.resources.throttleReason && (
          <div
            className="px-6 py-3 text-[13px] sm:px-8"
            style={{ background: 'color-mix(in srgb, var(--yellow) 12%, transparent)', color: 'var(--label)' }}
          >
            Rallentato: {status.resources.throttleReason}
          </div>
        )}
        {status?.lastError && status.state === 'error' && (
          <div
            className="px-6 py-3 text-[13px] sm:px-8"
            style={{ background: 'color-mix(in srgb, var(--red) 11%, transparent)', color: 'var(--label)' }}
          >
            {status.lastError}
          </div>
        )}
      </div>

      {/* Profilo, runtime e avvio manuale */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Section title="Sistema">
          <div className="rows-inset">
            <div className="flex items-center gap-3 px-4 py-[11px]">
              {res?.profile === 'day' ? (
                <Sun className="h-5 w-5" style={{ color: 'var(--orange)' }} />
              ) : (
                <Moon className="h-5 w-5" style={{ color: 'var(--indigo)' }} />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[15px] text-label">
                  {res?.profile === 'day' ? 'Profilo giorno, conservativo' : 'Profilo notte, potenza'}
                </div>
                <div className="text-[13px] text-label-2 tabular">
                  {res?.activeThreads ?? '–'} thread, contesto {res?.numCtx ?? '–'}, pausa {res?.cooldownSec ?? '–'} s
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 px-4 py-[11px]">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: ollama?.reachable ? 'var(--green)' : 'var(--red)', margin: '0 5px' }}
              />
              <div className="min-w-0 flex-1">
                <div className="text-[15px] text-label">Ollama {ollama?.reachable ? 'online' : 'offline'}</div>
                <div className="truncate text-[13px] text-label-2">
                  {ollama?.running && ollama.running.length > 0
                    ? `In RAM: ${ollama.running[0].name} (${formatBytesGb(ollama.running[0].size)})`
                    : ollama?.models && ollama.models.length > 0
                      ? `${ollama.models.length} modelli pronti, inattivo`
                      : ollama?.error || 'Nessun modello scaricato'}
                </div>
              </div>
            </div>
          </div>
        </Section>

        <Section title="Avvio manuale" footer="Esegue subito un passo del ciclo sulla missione scelta, fuori dal loop automatico.">
          <div className="flex flex-wrap items-center gap-3 p-4">
            {missions.length > 0 ? (
              <>
                <label htmlFor="cr-mission" className="sr-only">
                  Missione
                </label>
                <select
                  id="cr-mission"
                  value={selectedMissionId}
                  onChange={(e) => setSelectedMissionId(e.target.value)}
                  className="field min-w-0 flex-1"
                >
                  {missions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <Button
                  variant="filled"
                  tint="blue"
                  icon={<Zap className="h-3.5 w-3.5" fill="currentColor" />}
                  onClick={handleManualTrigger}
                  disabled={busyAction}
                >
                  Esegui un passo
                </Button>
              </>
            ) : (
              <p className="text-[14px] text-label-2">Crea una missione per poter avviare un passo manuale.</p>
            )}
          </div>
        </Section>
      </div>

      {/* Log e storico */}
      <div className="grid grid-cols-1 gap-6 2xl:grid-cols-12">
        <Section
          title="Log in diretta"
          className="2xl:col-span-5"
          accessory={<Capsule tint="green" dot live>Live</Capsule>}
        >
          <div className="scroll-soft h-[380px] overflow-y-auto py-2">
            {logs.length === 0 ? (
              <EmptyState title="Nessun evento">I messaggi dell’orchestrator compaiono qui in tempo reale.</EmptyState>
            ) : (
              [...logs].reverse().map((l, idx) => (
                <div key={`${l.ts}-${idx}`} className="flex gap-3 px-4 py-1.5 text-[13px] leading-snug">
                  <span className="shrink-0 text-label-3 tabular">{formatTime(l.ts)}</span>
                  <span
                    className="min-w-0 break-words"
                    style={{
                      color: l.level === 'error' ? 'var(--red)' : l.level === 'warn' ? 'var(--orange)' : 'var(--label)',
                    }}
                  >
                    {l.msg}
                  </span>
                </div>
              ))
            )}
          </div>
        </Section>

        <Section title="Ultimi run" className="2xl:col-span-7">
          {runs.length === 0 ? (
            <EmptyState title="Nessun run">Lo storico si riempie appena il loop esegue il primo agente.</EmptyState>
          ) : (
            <div className="scroll-soft max-h-[380px] overflow-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="sticky top-0 bg-elevated text-[12px] text-label-2">
                  <tr className="shadow-[inset_0_-0.5px_0_var(--separator)]">
                    <th className="px-4 py-2.5 font-medium">Ora</th>
                    <th className="px-3 py-2.5 font-medium">Agente</th>
                    <th className="px-3 py-2.5 font-medium">Target</th>
                    <th className="px-3 py-2.5 font-medium">Stato</th>
                    <th className="px-3 py-2.5 text-right font-medium">tok/s</th>
                    <th className="px-3 py-2.5 text-right font-medium">Prefill</th>
                    <th className="px-4 py-2.5 text-right font-medium">Finding</th>
                  </tr>
                </thead>
                <tbody className="rows">
                  {runs.map((r) => {
                    const s = runStatus[r.status] ?? { label: r.status, tint: 'gray' as Tint };
                    return (
                      <tr key={r.id} className="transition-colors hover:bg-fill/50">
                        <td className="px-4 py-2.5 whitespace-nowrap text-label-2 tabular">{formatTime(r.started_at)}</td>
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap text-label">
                          {r.cycle_order ? <span className="mr-1 text-label-3">{r.cycle_order}</span> : null}
                          {r.agent_name ?? '–'}
                        </td>
                        <td className="max-w-[200px] truncate px-3 py-2.5 text-label-2" title={r.target_label}>
                          {r.target_label}
                        </td>
                        <td className="px-3 py-2.5">
                          <Capsule tint={s.tint}>{s.label}</Capsule>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap text-label tabular">
                          {r.tokens_per_sec > 0 ? r.tokens_per_sec.toFixed(1) : '–'}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap text-label-2 tabular">
                          {r.prefill_ms > 0 ? `${(r.prefill_ms / 1000).toFixed(1)} s` : '–'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium text-label tabular">{r.findings_created}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
