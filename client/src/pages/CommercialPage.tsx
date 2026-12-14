import { Office, FileQueue, PdfCase } from './Office';
import { useEffect, useState } from 'react';
import { ExternalLink, FileSpreadsheet, ListChecks, Search, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { Banner, Button, Capsule, EmptyState, PageHeader, Section } from '../ui';
import { CommercialQueue } from './CommercialQueue';

type Preview = { file: string; headers: string[]; rows: string[][]; total: number; duplicates: Set<number> };
type SubTab = 'office' | 'queue' | 'research' | 'import';

async function previewFile(file: File): Promise<Preview> {
  if (file.size > 5 * 1024 * 1024) throw new Error('Il file supera il limite di 5 MB.');
  let records: string[][];
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    const sheet = await readSheet(file, 1);
    records = sheet.map((row) =>
      row.map((cell) => (cell instanceof Date ? cell.toISOString().slice(0, 10) : String(cell ?? ''))),
    );
  } else if (/\.csv$/i.test(file.name)) {
    const { default: Papa } = await import('papaparse');
    const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: 'greedy' });
    if (parsed.errors.some((error) => error.code !== 'UndetectableDelimiter')) {
      throw new Error('Il CSV contiene righe non leggibili.');
    }
    records = parsed.data;
  } else {
    throw new Error('Carica un file .xlsx o .csv.');
  }
  const [header, ...data] = records;
  if (!header || !data.length) throw new Error('Il file deve contenere intestazioni e almeno una riga.');
  if (header.length > 50 || data.length > 5000) throw new Error('Limite: 50 colonne e 5.000 righe.');
  if (data.some((row) => row.length > header.length))
    throw new Error('Una riga ha più colonne delle intestazioni.');
  const headers = header.map((cell, index) => cell.trim() || `Colonna ${index + 1}`);
  const exactKeys = headers.flatMap((cell, index) =>
    /^(e[- ]?mail|p\.?\s?iva|partita\s+iva|vat)$/i.test(cell) ? [index] : [],
  );
  const seen = new Map<string, number>();
  const duplicates = new Set<number>();
  data.forEach((row, index) => {
    for (const column of exactKeys) {
      const value = row[column]?.trim().toLowerCase();
      if (!value) continue;
      const key = `${column}:${value}`;
      const first = seen.get(key);
      if (first === undefined) seen.set(key, index);
      else {
        duplicates.add(first);
        duplicates.add(index);
      }
    }
  });
  return { file: file.name, headers, rows: data.slice(0, 25), total: data.length, duplicates };
}

export function CommercialPage() {
  const [subTab, setSubTab] = useState<SubTab>('office');
  const [status, setStatus] = useState<{
    cycle?: boolean;
    crm: boolean;
    research: boolean;
    webSearch: boolean;
  }>();
  const [mode, setMode] = useState<'crm' | 'research'>('research');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<{ title: string; url?: string; description?: string }[]>([]);
  const [searched, setSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [fileError, setFileError] = useState('');
  const [parsing, setParsing] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [briefSource, setBriefSource] = useState<'search' | 'file'>('search');
  const [brief, setBrief] = useState('');
  const [briefError, setBriefError] = useState('');
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    api
      .commercialStatus()
      .then((res) => {
        setStatus(res);
        if (res.crm) setMode('crm');
        else setMode('research');
      })
      .catch(() => setSearchError('Impossibile leggere lo stato dei collegamenti.'));
  }, []);

  async function generateBrief(event: React.FormEvent) {
    event.preventDefault();
    const evidence =
      briefSource === 'search' ? search : preview && { headers: preview.headers, rows: preview.rows };
    if (!evidence || (Array.isArray(evidence) && !evidence.length)) return;
    setBrief('');
    setBriefError('');
    setWriting(true);
    try {
      const result = await api.commercialBrief(instruction.trim(), JSON.stringify(evidence).slice(0, 10_000));
      setBrief(result.text);
    } catch (error) {
      setBriefError(error instanceof Error ? error.message : 'Analisi non riuscita.');
    } finally {
      setWriting(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSearchError('');
    setSearch([]);
    setSearched(false);
    setSearching(true);
    try {
      if (mode === 'crm') {
        const { results } = await api.commercialCrmSearch(query.trim());
        setSearch(
          results.map((row) => ({
            title: row.title,
            description: [row.company, row.email, row.status].filter(Boolean).join(' · '),
          })),
        );
      } else {
        setSearch((await api.commercialResearch(query.trim())).results);
      }
      setSearched(true);
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : 'Ricerca non riuscita.');
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Commerciale"
        subtitle="Monitora la coda delle pratiche commerciali, cerca aziende o analizza file Excel/CSV con il modello locale."
        actions={
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--fill)] p-1 text-[13px]">
            {(
              [
                ['queue', 'Coda & Pratiche', ListChecks],
                ['office', 'Ufficio commerciale', Sparkles],
                ['research', 'Ricerca & Analisi AI', Search],
                ['import', 'Controllo Excel / CSV', FileSpreadsheet],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  subTab === id ? 'bg-[var(--surface)] text-label shadow-xs' : 'text-label-2 hover:text-label'
                }`}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden />
                {label}
              </button>
            ))}
          </div>
        }
      />

      {subTab === 'office' && <Office />}
      {subTab === 'queue' && (
        <>
          <PdfCase />
          <CommercialQueue />
        </>
      )}

      {subTab === 'research' && (
        <div className="space-y-6">
          <Section
            title="Ricerca aziende e contatti"
            accessory={
              status && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Capsule tint={status.crm ? 'green' : 'gray'}>
                    Eco CRM: {status.crm ? 'Attivo' : 'Non configurato'}
                  </Capsule>
                  <Capsule tint={status.research ? 'green' : 'gray'}>
                    {status.webSearch ? 'Web Brave' : 'GLEIF'}: {status.research ? 'Attivo' : 'Off'}
                  </Capsule>
                </div>
              )
            }
          >
            <div className="space-y-4 p-5">
              <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
                <label className="grid gap-1 text-[12px] font-semibold text-label">
                  Fonte
                  <select
                    className="field"
                    value={mode}
                    disabled={searching}
                    onChange={(event) => {
                      setMode(event.target.value === 'crm' ? 'crm' : 'research');
                      setSearch([]);
                      setSearched(false);
                      setSearchError('');
                    }}
                  >
                    <option value="research">
                      {status?.webSearch ? 'Web pubblico' : 'Registro aziende GLEIF'}
                    </option>
                    <option value="crm">Eco CRM</option>
                  </select>
                </label>
                <label className="grid min-w-[220px] flex-1 gap-1 text-[12px] font-semibold text-label">
                  {mode === 'crm'
                    ? 'Nome, azienda o email'
                    : status?.webSearch
                      ? 'Azienda o settore'
                      : 'Ragione sociale'}
                  <input
                    className="field"
                    required
                    minLength={2}
                    maxLength={160}
                    placeholder={mode === 'crm' ? 'Es. Rossi, Hera…' : 'Es. Hera S.p.A.'}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <Button
                  type="submit"
                  variant="filled"
                  disabled={searching || !status?.[mode]}
                  icon={<Search className="size-3.5" />}
                >
                  {searching ? 'Ricerca…' : 'Cerca'}
                </Button>
              </form>

              {status && !status[mode] && (
                <Banner kind="error">Collegamento da configurare sul server per questa fonte.</Banner>
              )}
              {searchError && <Banner kind="error">{searchError}</Banner>}
              {searched && search.length === 0 && (
                <EmptyState title="Nessun risultato">
                  Prova con una ragione sociale o parola chiave diversa.
                </EmptyState>
              )}
              {search.length > 0 && (
                <ul className="divide-y divide-[var(--separator)] rounded-xl bg-[var(--fill)] px-4">
                  {search.map((row, index) => (
                    <li className="py-3" key={row.url ?? index}>
                      {row.url ? (
                        <a
                          className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-brand hover:underline"
                          href={row.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{row.title}</span>
                          <ExternalLink className="size-3.5 shrink-0" />
                        </a>
                      ) : (
                        <strong className="text-[14px] text-label">{row.title}</strong>
                      )}
                      {row.description && (
                        <p className="mt-0.5 text-[13px] text-label-2">{row.description}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>

          <Section title="Analisi con il modello locale">
            <div className="space-y-4 p-5">
              <form className="grid gap-3" onSubmit={generateBrief}>
                <label className="grid gap-1 text-[12px] font-semibold text-label">
                  Dati da analizzare
                  <select
                    className="field max-w-xs"
                    value={briefSource}
                    onChange={(event) => setBriefSource(event.target.value === 'search' ? 'search' : 'file')}
                  >
                    <option value="search">Ultimi risultati di ricerca ({search.length})</option>
                    <option value="file">
                      Righe visibili del file Excel/CSV ({preview ? preview.rows.length : 0})
                    </option>
                  </select>
                </label>
                <label className="grid gap-1 text-[12px] font-semibold text-label">
                  Cosa vuoi che prepari?
                  <textarea
                    rows={3}
                    className="field"
                    minLength={5}
                    maxLength={1000}
                    required
                    placeholder="Es. Riassumi i punti di forza per un primo contatto commerciale…"
                    value={instruction}
                    onChange={(event) => setInstruction(event.target.value)}
                  />
                </label>
                <div>
                  <Button
                    type="submit"
                    variant="filled"
                    disabled={writing || (briefSource === 'search' ? !search.length : !preview)}
                    icon={<Sparkles className="size-3.5" />}
                  >
                    {writing ? 'Analisi in corso…' : 'Analizza con il modello locale'}
                  </Button>
                </div>
              </form>
              {briefError && <Banner kind="error">{briefError}</Banner>}
              {brief && (
                <div className="rounded-xl bg-[var(--fill)] p-4">
                  <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-label">{brief}</p>
                </div>
              )}
            </div>
          </Section>
        </div>
      )}

      {subTab === 'import' && (
        <Section
          title="Anteprima e controllo duplicati"
          footer="L'anteprima resta nel browser. Puoi poi inviare le righe al modello locale dalla scheda Ricerca & Analisi AI."
        >
          <div className="space-y-4 p-5">
            <label className="grid gap-2 text-[13px] text-label-2">
              Carica un file Excel (.xlsx, primo foglio) o CSV (max 5 MB, 5.000 righe).
              <input
                type="file"
                accept=".xlsx,.csv"
                disabled={parsing}
                className="field"
                onChange={async (event) => {
                  const file = event.currentTarget.files?.[0];
                  setPreview(undefined);
                  setFileError('');
                  if (!file) return;
                  setParsing(true);
                  try {
                    setPreview(await previewFile(file));
                  } catch (error) {
                    setFileError(error instanceof Error ? error.message : 'File non leggibile.');
                  } finally {
                    setParsing(false);
                  }
                }}
              />
            </label>
            {parsing && <p className="text-[13px] text-label-2">Lettura del file…</p>}
            {fileError && <Banner kind="error">{fileError}</Banner>}
            {preview && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Capsule tint="blue">{preview.file}</Capsule>
                  <Capsule tint="gray">{preview.total} righe totali</Capsule>
                  <Capsule tint={preview.duplicates.size > 0 ? 'orange' : 'green'}>
                    {preview.duplicates.size} possibili doppioni (email / P.IVA)
                  </Capsule>
                </div>
                <FileQueue key={preview.file} {...preview} />
                <div className="overflow-auto rounded-xl border border-[var(--separator)]">
                  <table className="w-full border-collapse text-left text-[13px]">
                    <thead className="bg-[var(--fill)]">
                      <tr>
                        <th className="p-2.5 font-semibold text-label">Controllo</th>
                        {preview.headers.map((value, i) => (
                          <th className="p-2.5 font-semibold text-label" key={i} scope="col">
                            {value}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--separator)]">
                      {preview.rows.map((row, index) => (
                        <tr key={index}>
                          <td className="p-2.5">
                            {preview.duplicates.has(index) ? (
                              <Capsule tint="orange">Doppione</Capsule>
                            ) : (
                              <span className="text-label-2">OK</span>
                            )}
                          </td>
                          {preview.headers.map((_, col) => (
                            <td className="p-2.5 text-label-2" key={col}>
                              {row[col]?.slice(0, 300)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </Section>
      )}
    </div>
  );
}
