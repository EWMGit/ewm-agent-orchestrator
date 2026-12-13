import { useEffect, useState, type FormEvent } from 'react';
import { FolderGit2, Moon, Plus, RefreshCw, Sun } from 'lucide-react';
import { api } from '../api/client';
import type { Mission, Severity, SystemSettings, WorkUnit } from '../types';

const SEVERITY_OPTIONS: Array<{ value: Severity; label: string }> = [
  { value: 'info', label: 'Info (tutti)' },
  { value: 'low', label: 'Basso' },
  { value: 'medium', label: 'Medio' },
  { value: 'high', label: 'Alto' },
  { value: 'critical', label: 'Critico' },
];
import { Banner, Button, Field, IconTile, PageHeader, Section, Switch, cx } from '../ui';

const SETTINGS_SAVED = 'Profilo risorse giorno/notte salvato.';

/** Riga "etichetta a sinistra, campo a destra" come nelle Impostazioni. */
function SettingRow({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-2">
      <label htmlFor={id} className="text-[15px] text-label">
        {label}
      </label>
      <div className="w-[132px] shrink-0">{children}</div>
    </div>
  );
}

export function MissionsPage() {
  const [missions, setMissions] = useState<Mission[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const [units, setUnits] = useState<WorkUnit[]>([]);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [messageOk, setMessageOk] = useState(true);

  // Form nuova missione
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRepo, setNewRepo] = useState('');
  const [newBranch, setNewBranch] = useState('main');
  const [newEnableOrchestrator, setNewEnableOrchestrator] = useState(false);

  async function loadAll() {
    const [mRes, sRes] = await Promise.all([api.getMissions(), api.getSettings()]);
    setMissions(mRes.missions);
    setSettings(sRes.settings);
    if (!selectedMissionId && mRes.missions[0]) {
      setSelectedMissionId(mRes.missions[0].id);
    }
  }

  async function loadUnits(missionId: string) {
    const res = await api.getMissionUnits(missionId);
    setUnits(res.units);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    if (selectedMissionId) void loadUnits(selectedMissionId);
  }, [selectedMissionId]);

  async function handleSync(id: string) {
    setSyncingId(id);
    setMessage(null);
    try {
      const res = await api.syncMission(id);
      setMessageOk(true);
      setMessage(`Sync completato: commit ${res.cursor.slice(0, 8)}, ${res.unitsCount} work unit.`);
      await loadAll();
      if (selectedMissionId === id) await loadUnits(id);
    } catch (err) {
      setMessageOk(false);
      setMessage(err instanceof Error ? err.message : 'Errore sync');
    } finally {
      setSyncingId(null);
    }
  }

  async function handleToggleMission(m: Mission) {
    await api.updateMission(m.id, { enabled: !m.enabled });
    await loadAll();
  }

  async function handleCreateMission(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newRepo.trim()) return;
    await api.createMission({
      name: newName.trim(),
      description: `Analisi codebase ${newRepo.trim()} (${newBranch})`,
      adapter_type: 'git_codebase',
      config_json: {
        repo_url: newRepo.trim(),
        branch: newBranch.trim() || 'main',
        max_pack_chars: 26000,
      },
      enabled: true,
      seed_default_agents: true,
      enable_orchestrator: newEnableOrchestrator,
    });
    setNewName('');
    setNewRepo('');
    setNewBranch('main');
    setNewEnableOrchestrator(false);
    setShowNewForm(false);
    await loadAll();
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    setMessage(null);
    try {
      const res = await api.updateSettings({
        day_start_hour: settings.day_start_hour,
        day_end_hour: settings.day_end_hour,
        day_threads: settings.day_threads,
        night_threads: settings.night_threads,
        day_model: settings.day_model,
        night_model: settings.night_model,
        num_ctx: settings.num_ctx,
        day_cooldown_sec: settings.day_cooldown_sec,
        night_cooldown_sec: settings.night_cooldown_sec,
        day_max_load: settings.day_max_load,
        night_max_load: settings.night_max_load,
        min_free_ram_gb: settings.min_free_ram_gb,
        verify_min_severity: settings.verify_min_severity,
        store_min_severity: settings.store_min_severity,
        rescan_unchanged_days: settings.rescan_unchanged_days,
      });
      setSettings(res.settings);
      setMessageOk(true);
      setMessage(SETTINGS_SAVED);
    } finally {
      setSavingSettings(false);
    }
  }

  const selectedMission = missions.find((m) => m.id === selectedMissionId) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Missioni e limiti"
        subtitle="I repository che gli agenti analizzano e quanta macchina possono usare, di giorno e di notte."
        actions={
          <Button
            variant={showNewForm ? 'gray' : 'filled'}
            tint="blue"
            icon={showNewForm ? undefined : <Plus className="h-4 w-4" strokeWidth={2.5} />}
            onClick={() => setShowNewForm(!showNewForm)}
          >
            {showNewForm ? 'Annulla' : 'Nuova missione'}
          </Button>
        }
      />

      {message && (
        <Banner kind={messageOk ? 'success' : 'error'} onClose={() => setMessage(null)}>
          {message}
        </Banner>
      )}

      {showNewForm && (
        <Section title="Nuova missione" footer="Gli agenti predefiniti vengono creati in automatico.">
          <form onSubmit={handleCreateMission}>
            <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-[1fr_2fr_140px]">
              <Field label="Nome" htmlFor="new-mission-name">
                <input
                  id="new-mission-name"
                  required
                  placeholder="Audit sito-ewm"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="field"
                />
              </Field>
              <Field label="Repository" htmlFor="new-mission-repo">
                <input
                  id="new-mission-repo"
                  required
                  placeholder="https://github.com/EWMGit/sito-ewm.git"
                  value={newRepo}
                  onChange={(e) => setNewRepo(e.target.value)}
                  className="field"
                />
              </Field>
              <Field label="Branch" htmlFor="new-mission-branch">
                <input
                  id="new-mission-branch"
                  placeholder="main"
                  value={newBranch}
                  onChange={(e) => setNewBranch(e.target.value)}
                  className="field"
                />
              </Field>
            </div>
            <div className="flex items-center gap-4 px-4 py-3 shadow-[inset_0_0.5px_0_var(--separator)]">
              <div className="min-w-0 flex-1">
                <div className="text-[15px] text-label">Attiva subito l’AI Orchestrator</div>
                <div className="text-[13px] text-label-2">
                  Se spento, la missione parte con la scansione deterministica. Puoi attivarlo dopo da Subagenti.
                </div>
              </div>
              <Switch
                label="Attiva subito l’AI Orchestrator"
                checked={newEnableOrchestrator}
                onChange={setNewEnableOrchestrator}
                tint="purple"
              />
            </div>
            <div className="flex justify-end px-4 py-3 shadow-[inset_0_0.5px_0_var(--separator)]">
              <Button type="submit" variant="filled">
                Crea missione
              </Button>
            </div>
          </form>
        </Section>
      )}

      {/* Missioni */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {missions.map((m) => {
          const selected = selectedMissionId === m.id;
          return (
            <div
              key={m.id}
              onClick={() => setSelectedMissionId(m.id)}
              className={cx(
                'group-inset cursor-pointer p-4 transition-shadow',
                selected && '!shadow-[0_0_0_2px_var(--brand)]'
              )}
            >
              <div className="flex items-start gap-3">
                <IconTile tint={m.enabled ? 'teal' : 'gray'} size={40}>
                  <FolderGit2 className="h-[22px] w-[22px]" strokeWidth={2} />
                </IconTile>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-[16px] font-semibold tracking-[-0.01em] text-label">{m.name}</h3>
                  <p className="truncate text-[13px] text-label-2">
                    {m.config_json.repo_url || m.config_json.local_path}, branch {m.config_json.branch ?? 'main'}
                  </p>
                </div>
                <div onClick={(e) => e.stopPropagation()}>
                  <Switch
                    label={m.enabled ? 'Disattiva missione' : 'Attiva missione'}
                    checked={m.enabled}
                    onChange={() => void handleToggleMission(m)}
                  />
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                {[
                  { label: 'Agenti', value: m.agents_count ?? 0 },
                  { label: 'Work unit', value: m.units_count ?? 0 },
                  { label: 'Finding aperti', value: m.open_findings_count ?? 0 },
                ].map((s) => (
                  <div key={s.label} className="rounded-[10px] bg-tertiary px-3 py-2">
                    <div className="text-[20px] leading-tight font-semibold text-label tabular">{s.value}</div>
                    <div className="text-[12px] text-label-2">{s.label}</div>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-[12px] text-label-2">
                  {m.last_cursor ? (
                    <>
                      Ultimo commit <code className="text-label">{m.last_cursor.slice(0, 8)}</code>
                    </>
                  ) : (
                    'Mai sincronizzata'
                  )}
                </span>
                <Button
                  variant="tinted"
                  tint="blue"
                  size="sm"
                  disabled={syncingId === m.id}
                  icon={<RefreshCw className={cx('h-3.5 w-3.5', syncingId === m.id && 'animate-spin')} />}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleSync(m.id);
                  }}
                >
                  {syncingId === m.id ? 'Sync in corso' : 'Sync'}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Work unit della missione selezionata */}
      {units.length > 0 && (
        <Section title={`Work unit di ${selectedMission?.name ?? 'missione'} (${units.length})`}>
          <div className="scroll-soft max-h-72 overflow-y-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="sticky top-0 bg-elevated text-[12px] text-label-2">
                <tr className="shadow-[inset_0_-0.5px_0_var(--separator)]">
                  <th className="px-4 py-2.5 font-medium">Unità</th>
                  <th className="px-3 py-2.5 font-medium">Tipo</th>
                  <th className="px-3 py-2.5 font-medium">Avanzamento ciclo</th>
                  <th className="px-4 py-2.5 text-right font-medium">Hash</th>
                </tr>
              </thead>
              <tbody className="rows">
                {units.map((u) => (
                  <tr key={u.id} className="hover:bg-fill/40">
                    <td className="px-4 py-2 text-label">{u.title}</td>
                    <td className="px-3 py-2 text-label-2">{u.unit_type}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <div className="flex gap-[3px]" aria-label={`${u.last_agent_order} di 4`}>
                          {[1, 2, 3, 4].map((step) => (
                            <span
                              key={step}
                              className="h-1.5 w-4 rounded-full"
                              style={{ background: step <= u.last_agent_order ? 'var(--green)' : 'var(--fill-strong)' }}
                            />
                          ))}
                        </div>
                        <span className="text-[12px] text-label-2 tabular">{u.last_agent_order}/4</span>
                      </div>
                    </td>
                    <td className="px-4 py-2 text-right text-label-3 tabular">
                      <code>{u.content_hash.slice(0, 8)}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {/* Limiti di risorse */}
      {settings && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[22px] font-bold tracking-[-0.02em] text-label">Limiti di risorse</h2>
              <p className="mt-0.5 text-[14px] text-label-2">Server i7-7700 con 62 GB di RAM.</p>
            </div>
            <Button type="submit" variant="filled" disabled={savingSettings}>
              {savingSettings ? 'Salvataggio…' : 'Salva profilo'}
            </Button>
          </div>

          <Section title="Generale">
            <div className="rows-inset">
              <SettingRow id="set-day-start" label="Inizio del giorno (ora)">
                <input
                  id="set-day-start"
                  type="number"
                  min={0}
                  max={23}
                  value={settings.day_start_hour}
                  onChange={(e) => setSettings({ ...settings, day_start_hour: Number(e.target.value) })}
                  className="field text-right tabular"
                />
              </SettingRow>
              <SettingRow id="set-day-end" label="Fine del giorno (ora)">
                <input
                  id="set-day-end"
                  type="number"
                  min={0}
                  max={23}
                  value={settings.day_end_hour}
                  onChange={(e) => setSettings({ ...settings, day_end_hour: Number(e.target.value) })}
                  className="field text-right tabular"
                />
              </SettingRow>
              <SettingRow id="set-ctx" label="Finestra di contesto (num_ctx)">
                <input
                  id="set-ctx"
                  type="number"
                  min={4096}
                  max={65536}
                  step={2048}
                  value={settings.num_ctx}
                  onChange={(e) => setSettings({ ...settings, num_ctx: Number(e.target.value) })}
                  className="field text-right tabular"
                />
              </SettingRow>
              <SettingRow id="set-ram" label="RAM libera minima (GB)">
                <input
                  id="set-ram"
                  type="number"
                  min={4}
                  max={50}
                  step={1}
                  value={settings.min_free_ram_gb}
                  onChange={(e) => setSettings({ ...settings, min_free_ram_gb: Number(e.target.value) })}
                  className="field text-right tabular"
                />
              </SettingRow>
              <SettingRow id="set-verify-sev" label="Verifica automatica da gravità">
                <select
                  id="set-verify-sev"
                  value={settings.verify_min_severity}
                  onChange={(e) => setSettings({ ...settings, verify_min_severity: e.target.value as Severity })}
                  className="field text-right"
                >
                  {SEVERITY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </SettingRow>
              <SettingRow id="set-store-sev" label="Salva finding da gravità">
                <select
                  id="set-store-sev"
                  value={settings.store_min_severity}
                  onChange={(e) => setSettings({ ...settings, store_min_severity: e.target.value as Severity })}
                  className="field text-right"
                >
                  {SEVERITY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </SettingRow>
              <SettingRow id="set-rescan-days" label="Rianalizza codice invariato dopo (giorni, 0 = mai)">
                <input
                  id="set-rescan-days"
                  type="number"
                  min={0}
                  max={365}
                  step={1}
                  value={settings.rescan_unchanged_days ?? 30}
                  onChange={(e) => setSettings({ ...settings, rescan_unchanged_days: Number(e.target.value) })}
                  className="field text-right tabular"
                />
              </SettingRow>
            </div>
          </Section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Section
              title={
                <span className="inline-flex items-center gap-1.5">
                  <Sun className="h-3.5 w-3.5" style={{ color: 'var(--orange)' }} /> Giorno
                </span>
              }
            >
              <div className="rows-inset">
                <SettingRow id="set-day-model" label="Modello">
                  <input
                    id="set-day-model"
                    value={settings.day_model}
                    onChange={(e) => setSettings({ ...settings, day_model: e.target.value })}
                    className="field text-right"
                  />
                </SettingRow>
                <SettingRow id="set-day-threads" label="Thread CPU">
                  <input
                    id="set-day-threads"
                    type="number"
                    min={1}
                    max={8}
                    value={settings.day_threads}
                    onChange={(e) => setSettings({ ...settings, day_threads: Number(e.target.value) })}
                    className="field text-right tabular"
                  />
                </SettingRow>
                <SettingRow id="set-day-cooldown" label="Pausa tra run (s)">
                  <input
                    id="set-day-cooldown"
                    type="number"
                    min={0}
                    max={3600}
                    value={settings.day_cooldown_sec}
                    onChange={(e) => setSettings({ ...settings, day_cooldown_sec: Number(e.target.value) })}
                    className="field text-right tabular"
                  />
                </SettingRow>
                <SettingRow id="set-day-load" label="Carico massimo">
                  <input
                    id="set-day-load"
                    type="number"
                    step={0.5}
                    min={0.5}
                    max={16}
                    value={settings.day_max_load}
                    onChange={(e) => setSettings({ ...settings, day_max_load: Number(e.target.value) })}
                    className="field text-right tabular"
                  />
                </SettingRow>
              </div>
            </Section>

            <Section
              title={
                <span className="inline-flex items-center gap-1.5">
                  <Moon className="h-3.5 w-3.5" style={{ color: 'var(--indigo)' }} /> Notte
                </span>
              }
            >
              <div className="rows-inset">
                <SettingRow id="set-night-model" label="Modello">
                  <input
                    id="set-night-model"
                    value={settings.night_model}
                    onChange={(e) => setSettings({ ...settings, night_model: e.target.value })}
                    className="field text-right"
                  />
                </SettingRow>
                <SettingRow id="set-night-threads" label="Thread CPU">
                  <input
                    id="set-night-threads"
                    type="number"
                    min={1}
                    max={8}
                    value={settings.night_threads}
                    onChange={(e) => setSettings({ ...settings, night_threads: Number(e.target.value) })}
                    className="field text-right tabular"
                  />
                </SettingRow>
                <SettingRow id="set-night-cooldown" label="Pausa tra run (s)">
                  <input
                    id="set-night-cooldown"
                    type="number"
                    min={0}
                    max={3600}
                    value={settings.night_cooldown_sec}
                    onChange={(e) => setSettings({ ...settings, night_cooldown_sec: Number(e.target.value) })}
                    className="field text-right tabular"
                  />
                </SettingRow>
                <SettingRow id="set-night-load" label="Carico massimo">
                  <input
                    id="set-night-load"
                    type="number"
                    step={0.5}
                    min={0.5}
                    max={16}
                    value={settings.night_max_load}
                    onChange={(e) => setSettings({ ...settings, night_max_load: Number(e.target.value) })}
                    className="field text-right tabular"
                  />
                </SettingRow>
              </div>
            </Section>
          </div>
        </form>
      )}
    </div>
  );
}
