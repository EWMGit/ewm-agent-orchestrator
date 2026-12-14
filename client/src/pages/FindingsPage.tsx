import { useEffect, useState } from 'react';
import { CheckCircle2, ChevronRight, Clock3, Download, EyeOff, Search, ShieldAlert, ShieldCheck, Flag, XCircle } from 'lucide-react';
import { api, resolveApiPath } from '../api/client';
import type { Finding, FindingStats, Severity, TriageStatus, VerifierStatus } from '../types';
import { Button, Capsule, EmptyState, IconTile, PageHeader, Segmented, cx, tintVar, type Tint } from '../ui';

const SEVERITY: Record<Severity, { label: string; tint: Tint }> = {
  critical: { label: 'Critico', tint: 'red' },
  high: { label: 'Alto', tint: 'orange' },
  medium: { label: 'Medio', tint: 'yellow' },
  low: { label: 'Basso', tint: 'blue' },
  info: { label: 'Info', tint: 'gray' },
};

const VERIFIER: Record<VerifierStatus, { label: string; tint: Tint }> = {
  verified: { label: 'Verificato', tint: 'green' },
  pending: { label: 'Da verificare', tint: 'orange' },
  rejected: { label: 'Scartato', tint: 'red' },
  skipped: { label: 'Non verificato', tint: 'gray' },
};

const TRIAGE_LABELS: Record<TriageStatus, string> = {
  new: 'Nuovo',
  confirmed: 'Confermato',
  false_positive: 'Falso positivo',
  resolved: 'Risolto',
  ignored: 'Ignorato',
};

function Stat({ label, value, tint, icon: Icon }: {
  label: string;
  value: number;
  tint: Tint;
  icon: typeof ShieldCheck;
}) {
  return (
    <div className="metric-card">
      <div className="metric-heading">
        <IconTile tint={tint} size={31}><Icon className="size-4" strokeWidth={1.9} /></IconTile>
        <span>{label}</span>
      </div>
      <span className="metric-value">{value}</span>
    </div>
  );
}

function Detail({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="mb-1.5 text-[13px] font-semibold text-label">{title}</h4>
      {children}
    </div>
  );
}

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

  function exportVerified(format: 'markdown' | 'json' | 'csv') {
    const qs = new URLSearchParams({
      format,
      verifier_status: 'verified',
      triage_status: triageFilter,
      severity: severityFilter,
      category: categoryFilter,
      q: searchQuery,
    });
    window.location.href = resolveApiPath(`/api/findings/export?${qs.toString()}`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeader
          title="Triage finding"
          subtitle="I problemi trovati dai subagenti, filtrati dal verificatore. Decidi tu cosa confermare, risolvere o scartare."
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="filled"
            size="sm"
            icon={<Download className="h-3.5 w-3.5" />}
            onClick={() => exportVerified('markdown')}
          >
            Esporta Verificati (.md)
          </Button>
          <Button
            variant="gray"
            size="sm"
            icon={<Download className="h-3.5 w-3.5" />}
            onClick={() => exportVerified('json')}
          >
            JSON
          </Button>
          <Button
            variant="gray"
            size="sm"
            icon={<Download className="h-3.5 w-3.5" />}
            onClick={() => exportVerified('csv')}
          >
            CSV
          </Button>
        </div>
      </div>

      {/* Statistiche */}
      <div className="metrics-grid metrics-grid-compact">
        <Stat label="Verificati" value={stats?.verified ?? 0} tint="green" icon={ShieldCheck} />
        <Stat label="Critici o alti aperti" value={(stats?.open_critical ?? 0) + (stats?.open_high ?? 0)} tint="red" icon={ShieldAlert} />
        <Stat label="Da verificare" value={stats?.pending ?? 0} tint="orange" icon={Clock3} />
        <Stat label="Scartati" value={(stats?.rejected ?? 0) + (stats?.false_positive ?? 0)} tint="gray" icon={EyeOff} />
        <Stat label="Risolti" value={stats?.resolved ?? 0} tint="blue" icon={CheckCircle2} />
      </div>

      {/* Filtri */}
      <div className="group-inset space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Stato del verificatore"
            value={verifierFilter}
            onChange={setVerifierFilter}
            options={[
              { value: 'verified', label: 'Verificati' },
              { value: 'pending', label: 'Da verificare' },
              { value: 'rejected', label: 'Scartati' },
              { value: 'skipped', label: 'Non verificati' },
              { value: 'all', label: 'Tutti' },
            ]}
          />
          <div className="relative min-w-[min(220px,100%)] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-label-2" />
            <input
              type="search"
              aria-label="Cerca finding"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cerca per titolo, file o descrizione"
              className="field !pl-8"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Triage"
            value={triageFilter}
            onChange={(e) => setTriageFilter(e.target.value)}
            className="field !w-auto !py-1.5 text-[13px]"
          >
            <option value="all">Ogni triage</option>
            <option value="new">Nuovo</option>
            <option value="confirmed">Confermato</option>
            <option value="false_positive">Falso positivo</option>
            <option value="resolved">Risolto</option>
            <option value="ignored">Ignorato</option>
          </select>
          <select
            aria-label="Gravità"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="field !w-auto !py-1.5 text-[13px]"
          >
            <option value="all">Ogni gravità</option>
            <option value="critical">Critico</option>
            <option value="high">Alto</option>
            <option value="medium">Medio</option>
            <option value="low">Basso</option>
            <option value="info">Info</option>
          </select>
          <select
            aria-label="Agente"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="field !w-auto !py-1.5 text-[13px]"
          >
            <option value="all">Ogni agente</option>
            <option value="security">Sicurezza</option>
            <option value="flows">Flussi</option>
            <option value="costs">Costi</option>
            <option value="bugs">Bug</option>
          </select>
        </div>
      </div>

      {/* Lista */}
      <div className="group-inset">
        {loading && findings.length === 0 ? (
          <div className="flex justify-center py-14">
            <span className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-fill-strong border-t-label-2" aria-label="Caricamento" />
          </div>
        ) : findings.length === 0 ? (
          <EmptyState icon={<ShieldCheck className="h-9 w-9" />} title="Nessun finding">
            Niente corrisponde ai filtri scelti. Prova a includere tutti gli stati del verificatore.
          </EmptyState>
        ) : (
          <div className={cx('rows-inset transition-opacity', loading && 'opacity-60')} style={{ ['--row-inset' as string]: '20px' }}>
            {findings.map((f) => {
              const expanded = expandedId === f.id;
              const sev = SEVERITY[f.severity] ?? SEVERITY.info;
              const ver = VERIFIER[f.verifier_status] ?? VERIFIER.pending;
              return (
                <div key={f.id}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setExpandedId(expanded ? null : f.id)}
                    className="flex w-full cursor-pointer items-start gap-3.5 px-5 py-4 text-left transition-colors hover:bg-fill/40"
                  >
                    <span className="mt-[7px] h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: tintVar[sev.tint] }} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-label">{f.title}</h3>
                      <div className="mt-0.5 truncate text-[13px] text-label-2">
                        {f.target_ref || '–'}
                        {f.occurrences_count > 1 ? `, visto ${f.occurrences_count} volte` : ''}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Capsule tint={sev.tint}>{sev.label}</Capsule>
                        <Capsule tint={ver.tint}>
                          {ver.label}, {f.confidence}%
                        </Capsule>
                        <Capsule tint="gray">{f.agent_name || f.category}</Capsule>
                        {f.triage_status !== 'new' && <Capsule tint="indigo">{TRIAGE_LABELS[f.triage_status]}</Capsule>}
                      </div>
                    </div>
                    <ChevronRight
                      className={cx('mt-1 h-4 w-4 shrink-0 text-label-3 transition-transform duration-200', expanded && 'rotate-90')}
                    />
                  </button>

                  {expanded && (
                    <div className="space-y-5 px-5 pt-1 pb-5 pl-[44px]">
                      <Detail title="Descrizione">
                        <p className="max-w-[80ch] text-[14px] leading-relaxed whitespace-pre-wrap text-label">{f.description}</p>
                      </Detail>

                      {f.evidence_json?.snippet && (
                        <Detail title={`Evidenza in ${f.evidence_json.file_path ?? f.target_ref}`}>
                          <pre className="scroll-soft overflow-x-auto rounded-[10px] bg-tertiary p-3.5 text-[12.5px] leading-relaxed text-label">
                            {f.evidence_json.snippet}
                          </pre>
                        </Detail>
                      )}

                      {f.suggested_fix && (
                        <Detail title="Soluzione proposta">
                          <p className="max-w-[80ch] text-[14px] leading-relaxed whitespace-pre-wrap text-label">{f.suggested_fix}</p>
                        </Detail>
                      )}

                      {f.verifier_notes && (
                        <div
                          className="rounded-[12px] p-3.5"
                          style={{ background: `color-mix(in srgb, ${tintVar[ver.tint]} 9%, transparent)` }}
                        >
                          <div className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: tintVar[ver.tint] }}>
                            <ShieldCheck className="h-4 w-4" />
                            Verdetto del verificatore
                          </div>
                          <p className="text-[14px] leading-relaxed whitespace-pre-wrap text-label">{f.verifier_notes}</p>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button variant="tinted" tint="orange" icon={<Flag className="h-3.5 w-3.5" />} onClick={() => void setTriage(f.id, 'confirmed')}>
                          Conferma
                        </Button>
                        <Button variant="tinted" tint="green" icon={<CheckCircle2 className="h-3.5 w-3.5" />} onClick={() => void setTriage(f.id, 'resolved')}>
                          Segna risolto
                        </Button>
                        <Button variant="tinted" tint="red" icon={<XCircle className="h-3.5 w-3.5" />} onClick={() => void setTriage(f.id, 'false_positive')}>
                          Falso positivo
                        </Button>
                        <Button variant="gray" icon={<EyeOff className="h-3.5 w-3.5" />} onClick={() => void setTriage(f.id, 'ignored')}>
                          Ignora
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
