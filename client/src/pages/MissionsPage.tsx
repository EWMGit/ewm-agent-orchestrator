import { useEffect, useState, type FormEvent } from 'react';
import { FolderGit2, Layers, Plus, RefreshCw, Save, Sliders } from 'lucide-react';
import { api } from '../api/client';
import type { Mission, SystemSettings, WorkUnit } from '../types';

export function MissionsPage() {
  const [missions, setMissions] = useState<Mission[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const [units, setUnits] = useState<WorkUnit[]>([]);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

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
      setMessage(`Sync completato: commit ${res.cursor.slice(0, 8)}, ${res.unitsCount} work units.`);
      await loadAll();
      if (selectedMissionId === id) await loadUnits(id);
    } catch (err) {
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
      });
      setSettings(res.settings);
      setMessage('Profilo risorse Giorno/Notte salvato.');
    } finally {
      setSavingSettings(false);
    }
  }

  return (
    <div className="space-y-6">
      {message && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {message}
        </div>
      )}

      {/* Sezione Missioni */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FolderGit2 className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">Missioni Attive</h2>
          </div>
          <button
            onClick={() => setShowNewForm(!showNewForm)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Nuova Missione Repo
          </button>
        </div>

        {showNewForm && (
          <form
            onSubmit={handleCreateMission}
            className="grid grid-cols-1 sm:grid-cols-4 gap-3 rounded-lg border border-slate-800 bg-slate-950 p-4"
          >
            <input
              required
              placeholder="Nome (es. Audit sito-ewm)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
            />
            <input
              required
              placeholder="https://github.com/EWMGit/sito-ewm.git"
              value={newRepo}
              onChange={(e) => setNewRepo(e.target.value)}
              className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
            />
            <div className="flex gap-2">
              <input
                placeholder="Branch"
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
                className="w-24 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                className="flex-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                Crea
              </button>
            </div>
            <label className="sm:col-span-4 inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={newEnableOrchestrator}
                onChange={(e) => setNewEnableOrchestrator(e.target.checked)}
              />
              Attiva subito l&apos;AI Orchestrator (Planner automatico) per questa missione (altrimenti parte in modalita sweep deterministico e puoi attivarlo da Subagenti)
            </label>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {missions.map((m) => (
            <div
              key={m.id}
              onClick={() => setSelectedMissionId(m.id)}
              className={`rounded-xl border p-4 cursor-pointer transition ${
                selectedMissionId === m.id
                  ? 'border-emerald-500/60 bg-emerald-500/5'
                  : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">{m.name}</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {m.config_json.repo_url || m.config_json.local_path} ({m.config_json.branch ?? 'main'})
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleSync(m.id);
                    }}
                    disabled={syncingId === m.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${syncingId === m.id ? 'animate-spin' : ''}`} />
                    Sync
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleToggleMission(m);
                    }}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer ${
                      m.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {m.enabled ? 'Attiva' : 'Disattiva'}
                  </button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-400 font-mono">
                <span>adapter: {m.adapter_type}</span>
                <span>agenti: {m.agents_count ?? 0}</span>
                <span>work units: {m.units_count ?? 0}</span>
                <span>cursor: {m.last_cursor ? m.last_cursor.slice(0, 8) : 'mai'}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Copertura Work Units della missione selezionata */}
        {units.length > 0 && (
          <div className="pt-2">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300 mb-2">
              <Layers className="h-4 w-4 text-cyan-400" />
              Work Units scoperte ({units.length})
            </div>
            <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 sticky top-0">
                  <tr>
                    <th className="px-3 py-2">Tipo</th>
                    <th className="px-3 py-2">Unità</th>
                    <th className="px-3 py-2 text-right">Stadio Ciclo</th>
                    <th className="px-3 py-2 text-right">Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {units.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-800/30">
                      <td className="px-3 py-1.5 font-mono text-[10px] text-cyan-300">{u.unit_type}</td>
                      <td className="px-3 py-1.5 text-slate-200">{u.title}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-emerald-300">
                        {u.last_agent_order}/4
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-slate-500">
                        {u.content_hash.slice(0, 8)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Pannello Cap Risorse & Fasce Giorno/Notte */}
      {settings && (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="h-5 w-5 text-cyan-400" />
              <h2 className="text-base font-semibold text-white">
                Cap Risorse & Fasce Orarie (i7-7700 / 62 GB RAM)
              </h2>
            </div>
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {savingSettings ? 'Salvataggio...' : 'Salva Profilo'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Inizio Giorno (ora 0-23)</label>
              <input
                type="number"
                min={0}
                max={23}
                value={settings.day_start_hour}
                onChange={(e) => setSettings({ ...settings, day_start_hour: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Fine Giorno (ora 0-23)</label>
              <input
                type="number"
                min={0}
                max={23}
                value={settings.day_end_hour}
                onChange={(e) => setSettings({ ...settings, day_end_hour: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Context Window (num_ctx)</label>
              <input
                type="number"
                min={4096}
                max={65536}
                step={2048}
                value={settings.num_ctx}
                onChange={(e) => setSettings({ ...settings, num_ctx: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">RAM Minima Libera Host (GB)</label>
              <input
                type="number"
                min={4}
                max={50}
                step={1}
                value={settings.min_free_ram_gb}
                onChange={(e) => setSettings({ ...settings, min_free_ram_gb: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Modello Giorno</label>
              <input
                value={settings.day_model}
                onChange={(e) => setSettings({ ...settings, day_model: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Thread CPU Giorno</label>
              <input
                type="number"
                min={1}
                max={8}
                value={settings.day_threads}
                onChange={(e) => setSettings({ ...settings, day_threads: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Cooldown Giorno (sec)</label>
              <input
                type="number"
                min={0}
                max={3600}
                value={settings.day_cooldown_sec}
                onChange={(e) => setSettings({ ...settings, day_cooldown_sec: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Soglia Max Load Giorno</label>
              <input
                type="number"
                step={0.5}
                min={0.5}
                max={16}
                value={settings.day_max_load}
                onChange={(e) => setSettings({ ...settings, day_max_load: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Modello Notte</label>
              <input
                value={settings.night_model}
                onChange={(e) => setSettings({ ...settings, night_model: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Thread CPU Notte</label>
              <input
                type="number"
                min={1}
                max={8}
                value={settings.night_threads}
                onChange={(e) => setSettings({ ...settings, night_threads: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Cooldown Notte (sec)</label>
              <input
                type="number"
                min={0}
                max={3600}
                value={settings.night_cooldown_sec}
                onChange={(e) =>
                  setSettings({ ...settings, night_cooldown_sec: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Soglia Max Load Notte</label>
              <input
                type="number"
                step={0.5}
                min={0.5}
                max={16}
                value={settings.night_max_load}
                onChange={(e) => setSettings({ ...settings, night_max_load: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
