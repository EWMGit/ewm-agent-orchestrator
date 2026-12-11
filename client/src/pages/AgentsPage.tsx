import { useEffect, useState } from 'react';
import { Bot, Brain, Plus, Save, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { Agent, Mission, ToolInfo } from '../types';

export function AgentsPage() {
  const [missions, setMissions] = useState<Mission[]>([]);
  const [selectedMissionId, setSelectedMissionId] = useState('');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Agent | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function loadInitial() {
    const [mRes, tRes] = await Promise.all([api.getMissions(), api.getTools()]);
    setMissions(mRes.missions);
    setTools(tRes.tools);
    const firstId = mRes.missions[0]?.id ?? '';
    setSelectedMissionId(firstId);
  }

  async function loadAgents(missionId: string) {
    if (!missionId) return;
    const res = await api.getAgents(missionId);
    setAgents(res.agents);
    if (res.agents.length > 0) {
      const current = res.agents.find((a) => a.id === selectedId) ?? res.agents[0];
      setSelectedId(current.id);
      setDraft({ ...current });
    } else {
      setSelectedId(null);
      setDraft(null);
    }
  }

  useEffect(() => {
    void loadInitial();
  }, []);

  useEffect(() => {
    if (selectedMissionId) void loadAgents(selectedMissionId);
  }, [selectedMissionId]);

  function selectAgent(agent: Agent) {
    setSelectedId(agent.id);
    setDraft({ ...agent });
    setFeedback(null);
  }

  function toggleTool(toolName: string) {
    if (!draft) return;
    const exists = draft.allowed_tools.includes(toolName);
    const next = exists
      ? draft.allowed_tools.filter((t) => t !== toolName)
      : [...draft.allowed_tools, toolName];
    setDraft({ ...draft, allowed_tools: next });
  }

  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    setFeedback(null);
    try {
      await api.updateAgent(draft.id, {
        name: draft.name,
        role: draft.role,
        system_prompt: draft.system_prompt,
        model_override: draft.model_override || null,
        use_thinking: draft.use_thinking,
        cycle_order: draft.cycle_order,
        is_verifier: draft.is_verifier,
        is_orchestrator: draft.is_orchestrator,
        enabled: draft.enabled,
        allowed_tools: draft.allowed_tools,
        max_tool_steps: draft.max_tool_steps,
        max_output_tokens: draft.max_output_tokens,
      });
      await loadAgents(selectedMissionId);
      setFeedback('Agente salvato correttamente.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Errore salvataggio');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateNew() {
    if (!selectedMissionId) return;
    const nextOrder = agents.length + 1;
    const slug = `custom_${Date.now().toString(36).slice(-4)}`;
    const { agent } = await api.createAgent({
      mission_id: selectedMissionId,
      name: `Nuovo Agente ${nextOrder}`,
      slug,
      role: 'Specialista personalizzato',
      system_prompt:
        'Sei un agente specializzato in sola lettura. Analizza il Context Pack e rispondi esclusivamente in JSON valido.',
      model_override: null,
      use_thinking: false,
      cycle_order: nextOrder,
      is_verifier: false,
      is_orchestrator: false,
      enabled: true,
      allowed_tools: ['read_lines', 'search_code'],
      max_tool_steps: 3,
      max_output_tokens: 1800,
    });
    await loadAgents(selectedMissionId);
    selectAgent(agent);
  }

  async function handleDelete() {
    if (!draft) return;
    if (!confirm(`Eliminare l'agente "${draft.name}"?`)) return;
    await api.deleteAgent(draft.id);
    setSelectedId(null);
    await loadAgents(selectedMissionId);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-semibold text-white">Subagenti & Ciclo Operativo</h2>
          <select
            value={selectedMissionId}
            onChange={(e) => setSelectedMissionId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
          >
            {missions.map((m) => (
              <option key={m.id} value={m.id}>
                Missione: {m.name}
              </option>
            ))}
          </select>
        </div>
        <button
          onClick={handleCreateNew}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> Nuovo Subagente
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Lista ordinata ciclo 1..5 */}
        <div className="lg:col-span-4 space-y-2.5">
          {agents.map((a) => (
            <button
              key={a.id}
              onClick={() => selectAgent(a)}
              className={`w-full text-left rounded-xl border p-3.5 transition cursor-pointer ${
                selectedId === a.id
                  ? 'border-emerald-500/60 bg-emerald-500/10'
                  : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-slate-800 font-mono text-xs font-semibold text-emerald-300">
                    {a.cycle_order}
                  </span>
                  <span className="text-sm font-medium text-white">{a.name}</span>
                  {a.is_orchestrator && (
                    <span title="AI Orchestrator (Tech Lead / Planner)">
                      <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                    </span>
                  )}
                  {a.is_verifier && (
                    <span title="Verificatore">
                      <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
                    </span>
                  )}
                  {a.use_thinking && (
                    <span title="Thinking Mode attivo">
                      <Brain className="h-3.5 w-3.5 text-purple-400" />
                    </span>
                  )}
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    a.enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  {a.enabled ? 'ON' : 'OFF'}
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-400 truncate">{a.role}</div>
              <div className="mt-1.5 font-mono text-[10px] text-slate-500">
                modello: {a.model_override || '(globale giorno/notte)'} • max {a.max_tool_steps} tool
              </div>
            </button>
          ))}
        </div>

        {/* Editor dettagliato */}
        <div className="lg:col-span-8">
          {!draft ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
              Seleziona o crea un subagente.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
              <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <Bot className="h-5 w-5 text-emerald-400" />
                  <h3 className="text-sm font-semibold text-white">Configurazione: {draft.name}</h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleDelete}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-xs text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Elimina
                  </button>
                  <button
                    onClick={handleSave}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" /> {saving ? 'Salvataggio...' : 'Salva'}
                  </button>
                </div>
              </div>

              {feedback && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  {feedback}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Nome</label>
                  <input
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Ruolo</label>
                  <input
                    value={draft.role}
                    onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Ordine Ciclo (0..N)</label>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={draft.cycle_order}
                    onChange={(e) => setDraft({ ...draft, cycle_order: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Override Modello (vuoto = globale)
                  </label>
                  <input
                    value={draft.model_override ?? ''}
                    onChange={(e) => setDraft({ ...draft, model_override: e.target.value || null })}
                    placeholder="es. gemma4:26b"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Max Tool Steps</label>
                  <input
                    type="number"
                    min={0}
                    max={12}
                    value={draft.max_tool_steps}
                    onChange={(e) => setDraft({ ...draft, max_tool_steps: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Max Output Tokens</label>
                  <input
                    type="number"
                    min={256}
                    max={8192}
                    step={128}
                    value={draft.max_output_tokens}
                    onChange={(e) =>
                      setDraft({ ...draft, max_output_tokens: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-5 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                  />
                  Agente Attivo (ON)
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.use_thinking}
                    onChange={(e) => setDraft({ ...draft, use_thinking: e.target.checked })}
                  />
                  Gemma 4 Thinking Mode (piu lento su CPU, piu profondo)
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.is_verifier}
                    onChange={(e) => setDraft({ ...draft, is_verifier: e.target.checked })}
                  />
                  Ruolo Verificatore (Gate anti-falsi positivi)
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.is_orchestrator}
                    onChange={(e) => setDraft({ ...draft, is_orchestrator: e.target.checked })}
                  />
                  Ruolo AI Orchestrator (Pianificatore Strategico)
                </label>
              </div>

              <div>
                <div className="text-[11px] text-slate-400 mb-1.5">Tool Read-Only Abilitati</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {tools.map((t) => (
                    <label
                      key={t.name}
                      className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 cursor-pointer hover:border-slate-700"
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={draft.allowed_tools.includes(t.name)}
                        onChange={() => toggleTool(t.name)}
                      />
                      <div>
                        <div className="font-mono text-xs text-emerald-300">{t.name}</div>
                        <div className="text-[11px] text-slate-400">{t.description}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">System Prompt</label>
                <textarea
                  rows={10}
                  value={draft.system_prompt}
                  onChange={(e) => setDraft({ ...draft, system_prompt: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 leading-relaxed focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
