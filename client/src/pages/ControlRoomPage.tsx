import { CommercialQueue } from './CommercialQueue';
import { useEffect, useState } from 'react';
import { Activity, Cpu, MemoryStick, Moon, Pause, Play, RefreshCw, Sun, Zap } from 'lucide-react';
import { api } from '../api/client';
import type { AgentRun, LogEntry, Mission, OllamaHealth, OrchestratorStatus } from '../types';
import {
  Button,
  Capsule,
  EmptyState,
  IconTile,
  Meter,
  PageHeader,
  Section,
  formatTime,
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

function ResourceMetric({
  icon: Icon,
  label,
  value,
  unit,
  detail,
  tint,
  percent,
  meterLabel,
}: {
  icon: typeof Cpu;
  label: string;
  value: string;
  unit?: string;
  detail: string;
  tint: Tint;
  percent: number;
  meterLabel: string;
}) {
  return (
    <div className="metric-card">
      <div className="metric-heading">
        <IconTile tint={tint} size={34}><Icon className="size-[17px]" strokeWidth={1.9} /></IconTile>
        <h2>{label}</h2>
      </div>
      <p className="metric-value">
        {value}
        {unit && <span className="metric-unit">{unit}</span>}
      </p>
      <p className="metric-detail">{detail}</p>
      <div className="mt-auto">
        <Meter value={percent} tint={tint} label={meterLabel} />
      </div>
    </div>
  );
}

export function ControlRoomPage({
  commercial = false,
  status,
  ollama,
  logs,
  onPause,
  onResume,
  onRefresh,
}: {
  commercial?: boolean;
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
  const [selectedModel, setSelectedModel] = useState('');
  const [switchingModel, setSwitchingModel] = useState(false);
  const [modelNotice, setModelNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    const active = status?.resources.activeModel;
    if (active && !selectedModel) {
      setSelectedModel(active);
    }
  }, [status?.resources.activeModel, selectedModel]);

  async function handleSwitchModel(scope: 'both' | 'current') {
    if (!selectedModel || !status) return;
    setSwitchingModel(true);
    setModelNotice(null);
    try {
      const isQwenLarge = /35b|32b|30b/i.test(selectedModel);
      const patch: Record<string, unknown> =
        scope === 'both'
          ? { day_model: selectedModel, night_model: selectedModel }
          : status.resources.profile === 'day'
            ? { day_model: selectedModel }
            : { night_model: selectedModel };
      if (isQwenLarge && status.resources.minFreeRamGb > 12) {
        patch.min_free_ram_gb = 10;
      }
      await api.updateSettings(patch);
      await onRefresh();
      setModelNotice(
        `Modello impostato su ${selectedModel} (${scope === 'both' ? 'Giorno + Notte' : `fascia ${status.resources.profile}`}). Entrera in uso dal prossimo run (o subito premendo Pausa -> Riprendi).`
      );
    } catch (err) {
      setModelNotice(err instanceof Error ? err.message : 'Errore cambio modello');
    } finally {
      setSwitchingModel(false);
    }
  }

  async function loadRunsAndMissions() {
    if (commercial) return;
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
  }, [commercial]);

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
    <div className="space-y-6">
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
              variant="gray"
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

      <div className="space-y-3">
        <div className="metrics-grid">
          <ResourceMetric
            icon={MemoryStick}
            tint={ramTint}
            label="Memoria"
            value={res ? res.hostUsedRamGb.toFixed(1) : '–'}
            unit={res ? `/ ${res.hostTotalRamGb.toFixed(0)} GB` : undefined}
            detail={
              res
                ? `${res.hostAvailableRamGb.toFixed(1)} GB liberi, minimo ${res.minFreeRamGb} GB`
                : 'In attesa dei dati'
            }
            percent={ramPct}
            meterLabel="Memoria utilizzata rispetto al totale"
          />
          <ResourceMetric
            icon={Cpu}
            tint="green"
            label="Carico CPU"
            value={res ? res.hostLoad1m.toFixed(2) : '–'}
            unit={res ? `/ ${res.maxLoad}` : undefined}
            detail={res ? `${res.hostLoad5m.toFixed(2)} negli ultimi 5 minuti, ${res.cpuCores} thread` : 'In attesa dei dati'}
            percent={loadPct}
            meterLabel="Carico CPU rispetto al limite"
          />
          {!commercial && <ResourceMetric
            icon={Activity}
            tint="teal"
            label="Velocità"
            value={lastSpeed > 0 ? lastSpeed.toFixed(1) : '–'}
            unit={lastSpeed > 0 ? 'tok/s' : undefined}
            detail={bestSpeed > 0 ? `Ultimo run, il migliore recente è ${bestSpeed.toFixed(1)}` : 'Nessun run misurato'}
            percent={speedPct}
            meterLabel="Velocità dell’ultimo run rispetto al migliore recente"
          />}
        </div>

        {/* Selettore rapido modello LLM in tempo reale */}
        <div className="group-inset flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-label">
              Modello attivo: <span className="font-mono">{res?.activeModel ?? '–'}</span>
            </div>
            <div className="text-[12px] text-label-2">
              {ollama?.running && ollama.running.length > 0
                ? `In RAM ora: ${ollama.running[0].name} (${formatBytesGb(ollama.running[0].size)})`
                : 'Switch in tempo reale tra i modelli scaricati su Ollama (1 solo modello in RAM alla volta).'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Seleziona modello Ollama"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="input min-w-[210px] text-[13px]"
            >
              {Array.from(
                new Set([
                  ...(ollama?.models.map((m) => m.name) ?? []),
                  ...(res?.activeModel ? [res.activeModel] : []),
                  'gemma4:26b',
                  'qwen4:35b-a3b-q4_K_M',
                ])
              ).map((name) => {
                const info = ollama?.models.find((m) => m.name === name);
                return (
                  <option key={name} value={name}>
                    {name} {info ? `(${formatBytesGb(info.size)})` : '(non scaricato)'}
                  </option>
                );
              })}
            </select>
            <Button
              variant="filled"
              size="sm"
              disabled={switchingModel || !selectedModel}
              onClick={() => void handleSwitchModel('both')}
            >
              {switchingModel ? 'Applico…' : 'Usa ora (24h)'}
            </Button>
            <Button
              variant="gray"
              size="sm"
              disabled={switchingModel || !selectedModel}
              onClick={() => void handleSwitchModel('current')}
            >
              Solo {res?.profile === 'night' ? 'Notte' : 'Giorno'}
            </Button>
          </div>

          {modelNotice && (
            <div className="w-full text-[12px] text-label-2">{modelNotice}</div>
          )}
        </div>

        {status?.resources.throttleReason && (
          <div
            className="rounded-[12px] px-4 py-3 text-[13px] wrap-anywhere"
            style={{ background: 'color-mix(in srgb, var(--yellow) 12%, transparent)', color: 'var(--label)' }}
          >
            Rallentato: {status.resources.throttleReason}
          </div>
        )}
        {status?.lastError && status.state === 'error' && (
          <div
            className="rounded-[12px] px-4 py-3 text-[13px] wrap-anywhere"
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

        {!commercial && <Section title="Avvio manuale" footer="Esegue subito un passo del ciclo sulla missione scelta, fuori dal loop automatico.">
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
        </Section>}
      </div>
      {commercial && <CommercialQueue />}

      {/* Log e storico */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <Section
          title="Log in diretta"
          className="xl:col-span-4"
          accessory={<Capsule tint="green" dot live>Live</Capsule>}
        >
          <div className="scroll-soft max-h-[360px] min-h-40 overflow-y-auto py-2">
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

        {!commercial && <Section title="Ultimi run" className="xl:col-span-8">
          {runs.length === 0 ? (
            <EmptyState title="Nessun run">Lo storico si riempie appena il loop esegue il primo agente.</EmptyState>
          ) : (
            <div className="scroll-soft max-h-[360px] overflow-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="sticky top-0 bg-tertiary text-[12px] text-label-2">
                  <tr className="shadow-[inset_0_-0.5px_0_var(--separator)]">
                    <th className="px-4 py-2.5 font-medium">Ora</th>
                    <th className="px-3 py-2.5 font-medium">Agente</th>
                    <th className="px-3 py-2.5 font-medium">Modello</th>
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
                        <td className="max-w-[140px] truncate px-3 py-2.5 font-mono text-[12px] text-label-2" title={r.model_used || '–'}>
                          {r.model_used || '–'}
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
        </Section>}
      </div>
    </div>
  );
}
