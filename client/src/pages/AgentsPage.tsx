import { useEffect, useState } from 'react';
import { Bot, Brain, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { Agent, Mission, ToolInfo } from '../types';
import { Banner, Button, EmptyState, Field, IconTile, PageHeader, Section, Switch, cx, type Tint } from '../ui';

const SAVED_MESSAGE = 'Agente salvato.';

function agentTint(a: Agent): Tint {
  if (a.is_orchestrator) return 'purple';
  if (a.is_verifier) return 'green';
  return 'indigo';
}

function ToggleRow({
  title,
  detail,
  checked,
  onChange,
  tint,
}: {
  title: string;
  detail: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  tint?: Tint;
}) {
  return (
    <div className="flex items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[15px] text-label">{title}</div>
        <div className="text-[13px] text-label-2">{detail}</div>
      </div>
      <Switch label={title} checked={checked} onChange={onChange} tint={tint} />
    </div>
  );
}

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
      setFeedback(SAVED_MESSAGE);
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
    <div className="space-y-8">
      <PageHeader
        title="Subagenti"
        subtitle="Gli agenti girano in ordine, dall’orchestrator al verificatore. Scegli un agente per modificarne ruolo, strumenti e prompt."
        actions={
          <>
            <label htmlFor="agents-mission" className="sr-only">
              Missione
            </label>
            <select
              id="agents-mission"
              value={selectedMissionId}
              onChange={(e) => setSelectedMissionId(e.target.value)}
              className="field !w-auto min-w-[180px]"
            >
              {missions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <Button variant="filled" tint="blue" icon={<Plus className="h-4 w-4" strokeWidth={2.5} />} onClick={handleCreateNew}>
              Nuovo subagente
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Elenco in ordine di ciclo */}
        <div className="lg:col-span-4">
          <Section title="Ciclo">
            {agents.length === 0 ? (
              <p className="px-4 py-4 text-[14px] text-label-2">Nessun agente in questa missione.</p>
            ) : (
              <div className="rows-inset" style={{ ['--row-inset' as string]: '56px' }}>
                {agents.map((a) => {
                  const active = selectedId === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => selectAgent(a)}
                      aria-current={active ? 'true' : undefined}
                      className={cx(
                        'flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors',
                        active ? 'bg-fill-strong' : 'hover:bg-fill/60',
                        !a.enabled && 'opacity-55'
                      )}
                    >
                      <span className="relative">
                        <IconTile tint={agentTint(a)} size={30}>
                          <span className="text-[13px] font-semibold tabular">{a.cycle_order}</span>
                        </IconTile>
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[15px] font-medium text-label">{a.name}</span>
                          {a.is_orchestrator && (
                            <span title="AI Orchestrator">
                              <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--purple)' }} />
                            </span>
                          )}
                          {a.is_verifier && (
                            <span title="Verificatore">
                              <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--green)' }} />
                            </span>
                          )}
                          {a.use_thinking && (
                            <span title="Thinking attivo">
                              <Brain className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--indigo)' }} />
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[13px] text-label-2">
                          {a.enabled ? a.role : `Spento, ${a.role}`}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Section>
        </div>

        {/* Editor */}
        <div className="lg:col-span-8">
          {!draft ? (
            <div className="group-inset">
              <EmptyState icon={<Bot className="h-9 w-9" />} title="Nessun agente selezionato">
                Scegli un agente dall’elenco o creane uno nuovo.
              </EmptyState>
            </div>
          ) : (
            <div className="space-y-7">
              <div className="flex flex-wrap items-center gap-4">
                <IconTile tint={agentTint(draft)} size={52}>
                  <Bot className="h-7 w-7" strokeWidth={2} />
                </IconTile>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[22px] font-bold tracking-[-0.02em] text-label">{draft.name}</h2>
                  <p className="truncate text-[14px] text-label-2">{draft.model_override || 'Modello globale giorno/notte'}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="destructive" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={handleDelete}>
                    Elimina
                  </Button>
                  <Button variant="filled" tint="blue" onClick={handleSave} disabled={saving}>
                    {saving ? 'Salvataggio…' : 'Salva'}
                  </Button>
                </div>
              </div>

              {feedback && (
                <Banner kind={feedback === SAVED_MESSAGE ? 'success' : 'error'} onClose={() => setFeedback(null)}>
                  {feedback}
                </Banner>
              )}

              <Section title="Identità">
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-[1fr_1fr_120px]">
                  <Field label="Nome" htmlFor="agent-name">
                    <input
                      id="agent-name"
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      className="field"
                    />
                  </Field>
                  <Field label="Ruolo" htmlFor="agent-role">
                    <input
                      id="agent-role"
                      value={draft.role}
                      onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                      className="field"
                    />
                  </Field>
                  <Field label="Ordine nel ciclo" htmlFor="agent-order">
                    <input
                      id="agent-order"
                      type="number"
                      min={0}
                      max={99}
                      value={draft.cycle_order}
                      onChange={(e) => setDraft({ ...draft, cycle_order: Number(e.target.value) })}
                      className="field tabular"
                    />
                  </Field>
                </div>
              </Section>

              <Section title="Modello e limiti" footer="Lascia vuoto il modello per usare quello globale del profilo giorno/notte.">
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-3">
                  <Field label="Modello dedicato" htmlFor="agent-model">
                    <input
                      id="agent-model"
                      value={draft.model_override ?? ''}
                      onChange={(e) => setDraft({ ...draft, model_override: e.target.value || null })}
                      placeholder="gemma4:26b"
                      className="field"
                    />
                  </Field>
                  <Field label="Passi con strumenti, massimo" htmlFor="agent-steps">
                    <input
                      id="agent-steps"
                      type="number"
                      min={0}
                      max={12}
                      value={draft.max_tool_steps}
                      onChange={(e) => setDraft({ ...draft, max_tool_steps: Number(e.target.value) })}
                      className="field tabular"
                    />
                  </Field>
                  <Field label="Token in uscita, massimo" htmlFor="agent-tokens">
                    <input
                      id="agent-tokens"
                      type="number"
                      min={256}
                      max={8192}
                      step={128}
                      value={draft.max_output_tokens}
                      onChange={(e) => setDraft({ ...draft, max_output_tokens: Number(e.target.value) })}
                      className="field tabular"
                    />
                  </Field>
                </div>
              </Section>

              <Section title="Comportamento">
                <div className="rows-inset">
                  <ToggleRow
                    title="Attivo"
                    detail="L’agente partecipa al ciclo."
                    checked={draft.enabled}
                    onChange={(v) => setDraft({ ...draft, enabled: v })}
                  />
                  <ToggleRow
                    title="Thinking"
                    detail="Ragionamento più profondo, più lento su CPU."
                    checked={draft.use_thinking}
                    onChange={(v) => setDraft({ ...draft, use_thinking: v })}
                    tint="indigo"
                  />
                  <ToggleRow
                    title="Verificatore"
                    detail="Filtra i falsi positivi prima del triage."
                    checked={draft.is_verifier}
                    onChange={(v) => setDraft({ ...draft, is_verifier: v })}
                  />
                  <ToggleRow
                    title="AI Orchestrator"
                    detail="Pianifica il lavoro degli altri agenti."
                    checked={draft.is_orchestrator}
                    onChange={(v) => setDraft({ ...draft, is_orchestrator: v })}
                    tint="purple"
                  />
                </div>
              </Section>

              <Section title="Strumenti in sola lettura">
                <div className="rows-inset">
                  {tools.map((t) => {
                    const on = draft.allowed_tools.includes(t.name);
                    return (
                      <label key={t.name} className="flex cursor-pointer items-center gap-4 px-4 py-3 hover:bg-fill/40">
                        <div className="min-w-0 flex-1">
                          <code className="text-[14px] font-medium text-label">{t.name}</code>
                          <div className="text-[13px] text-label-2">{t.description}</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggleTool(t.name)}
                          className="h-[22px] w-[22px] shrink-0 cursor-pointer rounded-full accent-[var(--blue)]"
                        />
                      </label>
                    );
                  })}
                </div>
              </Section>

              <Section title="System prompt">
                <label htmlFor="agent-prompt" className="sr-only">
                  System prompt
                </label>
                <textarea
                  id="agent-prompt"
                  rows={12}
                  value={draft.system_prompt}
                  onChange={(e) => setDraft({ ...draft, system_prompt: e.target.value })}
                  className="block w-full resize-y bg-transparent p-4 font-mono text-[13px] leading-relaxed text-label outline-none"
                />
              </Section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
