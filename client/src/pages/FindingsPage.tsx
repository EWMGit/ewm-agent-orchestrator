import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  EyeOff,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type { Finding, FindingStats, TriageStatus } from '../types';

const SEVERITY_BADGE: Record<string, string> = {
  critical: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  high: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  low: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  info: 'bg-slate-700/40 text-slate-300 border-slate-600/40',
};

const TRIAGE_LABELS: Record<TriageStatus, string> = {
  new: 'Nuovo',
  confirmed: 'Confermato',
  false_positive: 'Falso Positivo',
  resolved: 'Risolto',
  ignored: 'Ignorato',
};

export function FindingsPage() {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [stats, setStats] = useState<FindingStats | null>(null);
  const [verifierFilter, setVerifierFilter] = useState('verified');
  const [triageFilter, setTriageFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const res = await api.getFindings({
        verifier_status: verifierFilter,
        triage_status: triageFilter,
        severity: severityFilter,
        category: categoryFilter,
        q: searchQuery,
      });
      setFindings(res.findings);
      setStats(res.stats);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(() => void load(), 150);
    return () => clearTimeout(t);
  }, [verifierFilter, triageFilter, severityFilter, categoryFilter, searchQuery]);

  async function setTriage(id: string, status: TriageStatus) {
    await api.updateTriage(id, status);
    await load();
  }

  return (
    <div className="space-y-5">
      {/* KPI Statistiche */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
          <div className="text-[11px] text-slate-400">Verificati (Reali)</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-400">{stats?.verified ?? 0}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
          <div className="text-[11px] text-slate-400">Critici / Alti Aperti</div>
          <div className="mt-1 text-2xl font-semibold text-rose-400">
            {(stats?.open_critical ?? 0) + (stats?.open_high ?? 0)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
          <div className="text-[11px] text-slate-400">In Attesa Verificatore</div>
          <div className="mt-1 text-2xl font-semibold text-amber-300">{stats?.pending ?? 0}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
          <div className="text-[11px] text-slate-400">Scartati / Falsi Positivi</div>
          <div className="mt-1 text-2xl font-semibold text-slate-300">
            {(stats?.rejected ?? 0) + (stats?.false_positive ?? 0)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
          <div className="text-[11px] text-slate-400">Risolti</div>
          <div className="mt-1 text-2xl font-semibold text-cyan-400">{stats?.resolved ?? 0}</div>
        </div>
      </div>

      {/* Barra Filtri */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cerca titolo, file o descrizione..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 pl-9 pr-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <select
          value={verifierFilter}
          onChange={(e) => setVerifierFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
        >
          <option value="verified">Verificatore: Verificati</option>
          <option value="pending">Verificatore: Pending</option>
          <option value="rejected">Verificatore: Scartati</option>
          <option value="all">Verificatore: Tutti</option>
        </select>

        <select
          value={triageFilter}
          onChange={(e) => setTriageFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
        >
          <option value="all">Triage: Tutti</option>
          <option value="new">Nuovo</option>
          <option value="confirmed">Confermato</option>
          <option value="false_positive">Falso Positivo</option>
          <option value="resolved">Risolto</option>
          <option value="ignored">Ignorato</option>
        </select>

        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
        >
          <option value="all">Severita: Tutte</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
          <option value="info">Info</option>
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
        >
          <option value="all">Agente: Tutti</option>
          <option value="security">Sicurezza</option>
          <option value="flows">Flussi</option>
          <option value="costs">Costi</option>
          <option value="bugs">Bug</option>
        </select>
      </div>

      {/* Lista Finding */}
      <div className="space-y-3">
        {loading ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
            Caricamento finding...
          </div>
        ) : findings.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
            Nessun finding trovato con i filtri selezionati.
          </div>
        ) : (
          findings.map((f) => {
            const expanded = expandedId === f.id;
            return (
              <div
                key={f.id}
                className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden"
              >
                <div
                  onClick={() => setExpandedId(expanded ? null : f.id)}
                  className="flex flex-wrap items-center justify-between gap-3 p-4 cursor-pointer hover:bg-slate-800/30 transition"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          SEVERITY_BADGE[f.severity] ?? SEVERITY_BADGE.info
                        }`}
                      >
                        {f.severity}
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                        {f.agent_name || f.category}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] ${
                          f.verifier_status === 'verified'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : f.verifier_status === 'rejected'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {f.verifier_status} ({f.confidence}%)
                      </span>
                      <span className="rounded bg-slate-800/80 px-2 py-0.5 text-[10px] text-cyan-300">
                        {TRIAGE_LABELS[f.triage_status]}
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-sm font-medium text-white">{f.title}</h3>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400 truncate">
                      {f.target_ref || '-'} {f.occurrences_count > 1 ? `• visto ${f.occurrences_count}x` : ''}
                    </div>
                  </div>
                  <div className="text-slate-400">
                    {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-slate-800 bg-slate-950/60 p-4 space-y-4">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                        Descrizione tecnica
                      </div>
                      <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
                        {f.description}
                      </p>
                    </div>

                    {f.evidence_json?.snippet && (
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                          Evidenza ({f.evidence_json.file_path ?? f.target_ref})
                        </div>
                        <pre className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-[11px] text-emerald-200 overflow-x-auto">
                          {f.evidence_json.snippet}
                        </pre>
                      </div>
                    )}

                    {f.suggested_fix && (
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                          Soluzione proposta
                        </div>
                        <p className="text-xs text-cyan-200 whitespace-pre-wrap leading-relaxed">
                          {f.suggested_fix}
                        </p>
                      </div>
                    )}

                    {f.verifier_notes && (
                      <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300 mb-1">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Verdetto Verificatore
                        </div>
                        <p className="text-xs text-slate-300 whitespace-pre-wrap">{f.verifier_notes}</p>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
                      <span className="text-[11px] text-slate-400 mr-1">Imposta triage:</span>
                      <button
                        onClick={() => void setTriage(f.id, 'confirmed')}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1.5 text-xs text-amber-300 cursor-pointer"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" /> Conferma
                      </button>
                      <button
                        onClick={() => void setTriage(f.id, 'resolved')}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1.5 text-xs text-emerald-300 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Risolto
                      </button>
                      <button
                        onClick={() => void setTriage(f.id, 'false_positive')}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-xs text-rose-300 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Falso Positivo
                      </button>
                      <button
                        onClick={() => void setTriage(f.id, 'ignored')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-xs text-slate-300 cursor-pointer"
                      >
                        <EyeOff className="h-3.5 w-3.5" /> Ignora
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
