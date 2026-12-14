import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, Pause, Pencil, Play, Plus, RefreshCw, Send, Server, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { OrchestratorStatus } from '../types';
import { Button, Capsule, EmptyState, PageHeader, Section } from '../ui';

type RemoteNode = Awaited<ReturnType<typeof api.getNodes>>['nodes'][number];

export function NodesPage({ localStatus }: { localStatus: OrchestratorStatus | null }) {
  const [nodes, setNodes] = useState<RemoteNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form nuovo/modifica server remoto
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [section, setSection] = useState('commerciale');
  const [description, setDescription] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  function openAddForm() {
    setEditingId(null);
    setName('');
    setSection('commerciale');
    setDescription('');
    setBaseUrl('');
    setApiKey('');
    setEnabled(true);
    setShowAdd(true);
  }

  function openEditForm(node: RemoteNode) {
    setEditingId(node.id);
    setName(node.name);
    setSection(node.section);
    setDescription(node.description);
    setBaseUrl(node.base_url);
    setApiKey('');
    setEnabled(node.enabled);
    setShowAdd(true);
  }

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getNodes();
      setNodes(res.nodes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore caricamento server remoti');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (editingId) {
        await api.updateNode(editingId, {
          name,
          section,
          description,
          base_url: baseUrl,
          enabled,
          ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
        });
        setNotice(`Server "${name}" aggiornato.`);
      } else {
        await api.createNode({ name, section, description, base_url: baseUrl, api_key: apiKey });
        setNotice('Nuovo server di agenti collegato!');
      }
      setEditingId(null);
      setName('');
      setDescription('');
      setBaseUrl('');
      setApiKey('');
      setShowAdd(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossibile salvare il server');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(node: RemoteNode) {
    if (!confirm(`Scollegare il server "${node.name}"?`)) return;
    await api.deleteNode(node.id);
    await load();
  }

  async function handleRemoteAction(node: RemoteNode, action: 'pause' | 'resume' | 'replan') {
    setError(null);
    setNotice(null);
    try {
      await api.nodeAction(node.id, { action });
      setNotice(`Comando "${action}" inviato a ${node.name}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore invio comando');
    }
  }

  async function handleRemoteDirective(node: RemoteNode) {
    const text = prompt(`Scrivi una direttiva per il server "${node.name}":`);
    if (!text || text.trim().length < 4) return;
    setError(null);
    setNotice(null);
    try {
      await api.nodeAction(node.id, { action: 'directive', directive_text: text.trim() });
      setNotice(`Direttiva inviata a ${node.name}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore invio direttiva');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Server e sezioni"
        subtitle="Gestisci questa sezione (Coding) e collega altri server di agenti EWM (es. Commerciale, Operativo, GPU) da un unico hub."
        actions={
          <>
            <Button variant="gray" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>
              Aggiorna
            </Button>
            <Button variant="filled" icon={<Plus className="h-4 w-4" />} onClick={openAddForm}>
              Collega server
            </Button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-[12px] px-4 py-3 text-[13px]"
          style={{ background: 'color-mix(in srgb, var(--red) 12%, transparent)', color: 'var(--label)' }}
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          className="rounded-[12px] px-4 py-3 text-[13px]"
          style={{ background: 'color-mix(in srgb, var(--green) 12%, transparent)', color: 'var(--label)' }}
        >
          {notice}
        </div>
      )}

      {showAdd && (
        <Section title={editingId ? `Modifica server: ${name}` : 'Collega un altro server di agenti'}>
          <form onSubmit={handleSave} className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
            <div>
              <label htmlFor="node-name" className="mb-1 block text-[12px] text-label-2">
                Nome server / sezione
              </label>
              <input
                id="node-name"
                required
                placeholder="es. EWM Commerciale & Bandi"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="field w-full"
              />
            </div>
            <div>
              <label htmlFor="node-section" className="mb-1 block text-[12px] text-label-2">
                Categoria sezione
              </label>
              <select
                id="node-section"
                value={section}
                onChange={(e) => setSection(e.target.value)}
                className="field w-full"
              >
                <option value="commerciale">Commerciale</option>
                <option value="coding">Coding</option>
                <option value="operativo">Operativo</option>
                <option value="marketing">Marketing</option>
                <option value="gpu">Nodo GPU</option>
                <option value="custom">Altro</option>
              </select>
            </div>
            <div>
              <label htmlFor="node-url" className="mb-1 block text-[12px] text-label-2">
                URL pubblico HTTPS del server
              </label>
              <input
                id="node-url"
                type="url"
                required
                placeholder="https://sales-agents.ecowastemanagement.it"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="field w-full"
              />
            </div>
            <div>
              <label htmlFor="node-key" className="mb-1 block text-[12px] text-label-2">
                EXTERNAL_API_KEY del server remoto (cifrata server-side)
              </label>
              <input
                id="node-key"
                type="password"
                placeholder={editingId ? 'Lascia vuoto per mantenere la chiave attuale' : 'Chiave Bearer del nodo remoto'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="field w-full"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="node-desc" className="mb-1 block text-[12px] text-label-2">
                Descrizione (facoltativa)
              </label>
              <input
                id="node-desc"
                placeholder="es. Server dedicato a scouting bandi PA, lead e bozze offerte"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="field w-full"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
              {editingId ? (
                <label className="inline-flex items-center gap-2 text-[13px] text-label cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />
                  Server attivo
                </label>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="gray"
                  onClick={() => {
                    setShowAdd(false);
                    setEditingId(null);
                  }}
                >
                  Annulla
                </Button>
                <Button type="submit" variant="filled" disabled={saving}>
                  {saving ? 'Salvataggio…' : editingId ? 'Salva modifiche' : 'Salva e collega'}
                </Button>
              </div>
            </div>
          </form>
        </Section>
      )}

      {/* Sezione Locale (Coding) */}
      <Section title="Sezione corrente (Locale)">
        <div className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex items-start gap-3">
            <Server className="mt-0.5 h-5 w-5" style={{ color: 'var(--green)' }} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[15px] font-semibold text-label">EWM Coding Agents (Questo server)</span>
                <Capsule tint="green" dot>
                  Coding • Locale
                </Capsule>
              </div>
              <p className="mt-1 text-[13px] text-label-2">
                Modello: <span className="font-mono">{localStatus?.resources.activeModel ?? '–'}</span> • RAM libera:{' '}
                {localStatus ? `${localStatus.resources.hostAvailableRamGb.toFixed(1)} GB` : '–'} • Load:{' '}
                {localStatus ? localStatus.resources.hostLoad1m.toFixed(2) : '–'}
              </p>
            </div>
          </div>
          <Capsule tint={localStatus?.paused ? 'orange' : 'green'}>
            {localStatus?.paused ? 'In pausa' : 'Attivo H24'}
          </Capsule>
        </div>
      </Section>

      {/* Altri Server Collegati */}
      <Section title={`Altri server di agenti collegati (${nodes.length})`}>
        {loading ? (
          <div className="p-6 text-center text-[13px] text-label-2">Controllo stato server remoti…</div>
        ) : nodes.length === 0 ? (
          <EmptyState title="Nessun altro server collegato">
            Appena avvii il secondo server di agenti (es. sezione Commerciale), clicca “Collega server” in alto e inserisci il suo URL + EXTERNAL_API_KEY per controllarlo da qui.
          </EmptyState>
        ) : (
          <div className="rows">
            {nodes.map((n) => {
              const orch = n.live.summary?.orchestrator;
              const st = n.live.summary?.stats;
              return (
                <div key={n.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold text-label">{n.name}</span>
                        <Capsule tint="blue">{n.section}</Capsule>
                        <Capsule tint={n.live.reachable ? 'green' : 'red'} dot>
                          {n.live.reachable ? (orch?.paused ? 'Online (Pausa)' : 'Online') : `Offline (${n.live.error ?? 'irraggiungibile'})`}
                        </Capsule>
                      </div>
                      <div className="mt-1 font-mono text-[12px] text-label-2">{n.base_url}</div>
                      {n.description && <p className="mt-1 text-[13px] text-label-2">{n.description}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={n.base_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-[9px] bg-fill px-2.5 py-1.5 text-[12px] font-medium text-label hover:opacity-80"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Apri
                      </a>
                      {n.live.reachable && (
                        <>
                          <Button
                            size="sm"
                            variant="gray"
                            icon={<Send className="h-3.5 w-3.5" />}
                            onClick={() => void handleRemoteDirective(n)}
                          >
                            Direttiva
                          </Button>
                          {orch?.paused ? (
                            <Button
                              size="sm"
                              variant="tinted"
                              tint="green"
                              icon={<Play className="h-3.5 w-3.5" />}
                              onClick={() => void handleRemoteAction(n, 'resume')}
                            >
                              Riprendi
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="tinted"
                              tint="orange"
                              icon={<Pause className="h-3.5 w-3.5" />}
                              onClick={() => void handleRemoteAction(n, 'pause')}
                            >
                              Pausa
                            </Button>
                          )}
                        </>
                      )}
                      <Button
                        size="sm"
                        variant="gray"
                        aria-label="Modifica server"
                        icon={<Pencil className="h-3.5 w-3.5" />}
                        onClick={() => openEditForm(n)}
                      >
                        Modifica
                      </Button>
                      <Button
                        size="sm"
                        variant="gray"
                        aria-label="Scollega server"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => void handleDelete(n)}
                      />
                    </div>
                  </div>

                  {n.live.reachable && orch && (
                    <div className="flex flex-wrap gap-4 text-[12px] text-label-2">
                      <span>
                        Modello: <strong className="font-mono text-label">{orch.active_model ?? '–'}</strong>
                      </span>
                      <span>
                        RAM libera: <strong className="text-label">{orch.host_free_ram_gb?.toFixed(1) ?? '–'} GB</strong>
                      </span>
                      <span>
                        Load: <strong className="text-label">{orch.host_load_1m?.toFixed(2) ?? '–'}</strong>
                      </span>
                      {st && (
                        <span>
                          Aperti: <strong className="text-label">{st.verified_open ?? 0}</strong> (Critici/Alti:{' '}
                          {(st.open_critical ?? 0) + (st.open_high ?? 0)})
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}
