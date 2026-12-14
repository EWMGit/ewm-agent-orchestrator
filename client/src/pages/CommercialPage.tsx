import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Button, PageHeader } from '../ui';

type Preview = { file: string; headers: string[]; rows: string[][]; total: number; duplicates: Set<number> };

async function previewFile(file: File): Promise<Preview> {
  if (file.size > 5 * 1024 * 1024) throw new Error('Il file supera il limite di 5 MB.');
  let records: string[][];
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    const sheet = await readSheet(file, 1);
    records = sheet.map(row => row.map(cell => cell instanceof Date ? cell.toISOString().slice(0, 10) : String(cell ?? '')));
  } else if (/\.csv$/i.test(file.name)) {
    const { default: Papa } = await import('papaparse');
    const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: 'greedy' });
    if (parsed.errors.some(error => error.code !== 'UndetectableDelimiter')) throw new Error('Il CSV contiene righe non leggibili.');
    records = parsed.data;
  } else {
    throw new Error('Carica un file .xlsx o .csv.');
  }
  const [header, ...data] = records;
  if (!header || !data.length) throw new Error('Il file deve contenere intestazioni e almeno una riga.');
  if (header.length > 50 || data.length > 5000) throw new Error('Limite: 50 colonne e 5.000 righe.');
  if (data.some(row => row.length > header.length)) throw new Error('Una riga ha più colonne delle intestazioni.');
  const headers = header.map((cell, index) => cell.trim() || `Colonna ${index + 1}`);
  const exactKeys = headers.flatMap((cell, index) => /^(e[- ]?mail|p\.?\s?iva|partita\s+iva|vat)$/i.test(cell) ? [index] : []);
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
  const [status, setStatus] = useState<{ crm: boolean; research: boolean; webSearch: boolean }>();
  const [mode, setMode] = useState<'crm' | 'research'>('crm');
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

  async function generateBrief(event: React.FormEvent) {
    event.preventDefault();
    const evidence = briefSource === 'search' ? search : preview && { headers: preview.headers, rows: preview.rows };
    if (!evidence || (Array.isArray(evidence) && !evidence.length)) return;
    setBrief('');
    setBriefError('');
    setWriting(true);
    try {
      const result = await api.commercialBrief(instruction.trim(), JSON.stringify(evidence).slice(0, 10000));
      setBrief(result.text);
    } catch (error) {
      setBriefError(error instanceof Error ? error.message : 'Analisi non riuscita.');
    } finally {
      setWriting(false);
    }
  }

  useEffect(() => {
    api.commercialStatus().then(setStatus).catch(() => setSearchError('Impossibile leggere lo stato dei collegamenti.'));
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSearchError('');
    setSearch([]);
    setSearched(false);
    setSearching(true);
    try {
      if (mode === 'crm') {
        const { results } = await api.commercialCrmSearch(query.trim());
        setSearch(results.map(row => ({
          title: row.title, description: [row.company, row.email, row.status].filter(Boolean).join(' · '),
        })));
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
      <PageHeader title="Commerciale" subtitle="Cerca contatti in Eco CRM, trova fonti aziendali e controlla i file prima dell’importazione." />
      <details className="rounded-2xl bg-[var(--fill)] p-5">
        <summary className="cursor-pointer font-semibold">Ruoli commerciali · ciclo in progettazione</summary>
        <p className="mt-3 text-label-2">Il pilota funziona su richiesta. Queste mansioni sono previste per il ciclo automatico.</p>
        <ol className="mt-4 list-decimal space-y-3 pl-5">
          {[
            ['Coordinamento commerciale', 'Stabilisce le priorità, assegna le attività e valuta i risultati del ciclo.'],
            ['Ricerca aziende e opportunità', 'Individua gestori, territori serviti e nuovi affidamenti, indicando le fonti.'],
            ['Analisi gare e capitolati', 'Confronta i requisiti con i moduli EWM e segnala scadenze e lacune tecniche.'],
            ['Gestione CRM e follow-up', 'Controlla lo storico e i duplicati, prepara attività e bozze di contatto.'],
            ['Verifica finale', 'Controlla fonti, dati e autorizzazioni e rimanda le anomalie al coordinamento.'],
          ].map(([role, description]) => (
            <li key={role}><strong>{role}</strong><p className="text-label-2">{description}</p></li>
          ))}
        </ol>
        <p className="mt-4">Le modifiche al CRM e gli invii richiedono la tua conferma.</p>
      </details>
      <section className="space-y-4 rounded-2xl bg-[var(--fill)] p-5">
        <h2 className="text-lg font-semibold">Ricerca</h2>
        <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
          <label className="grid gap-1">
            Fonte
            <select className="rounded-lg border p-2" value={mode} disabled={searching} onChange={event => {
              setMode(event.target.value === 'crm' ? 'crm' : 'research');
              setSearch([]);
              setSearched(false);
              setSearchError('');
            }}>
              <option value="crm">Eco CRM</option>
              <option value="research">{status?.webSearch ? 'Web pubblico' : 'Registro aziende GLEIF'}</option>
            </select>
          </label>
          <label className="grid flex-1 gap-1">
            {mode === 'crm' ? 'Nome, azienda o email' : status?.webSearch ? 'Azienda o settore' : 'Ragione sociale'}
            <input className="rounded-lg border p-2" required minLength={2} maxLength={160} value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <Button type="submit" variant="filled" disabled={searching || !status?.[mode]}>
            {searching ? 'Ricerca in corso…' : 'Cerca'}
          </Button>
        </form>
        {mode === 'research' && <p className="text-label-2">{status?.webSearch ? 'Usa solo informazioni pubbliche. La query viene inviata a Brave.' : 'La ragione sociale viene cercata nel registro pubblico GLEIF. Sono presenti solo aziende con codice LEI.'}</p>}
        {status && !status[mode] && <p role="status">Collegamento da configurare per questa fonte.</p>}
        {searchError && <p role="alert">{searchError}</p>}
        {searched && search.length === 0 && <p role="status">Nessun risultato.</p>}
        {search.length > 0 && (
          <ul className="divide-y">
            {search.map((row, index) => <li className="py-2" key={row.url ?? index}>
              {row.url ? <a className="font-semibold underline" href={row.url} target="_blank" rel="noopener noreferrer">{row.title}</a> : <strong>{row.title}</strong>}
              {row.description && <p className="text-label-2">{row.description}</p>}
            </li>)}
          </ul>
        )}
      </section>
      <section className="space-y-4 rounded-2xl bg-[var(--fill)] p-5">
        <h2 className="text-lg font-semibold">Anteprima importazione</h2>
        <label className="grid gap-2">
          File Excel (.xlsx) o CSV, massimo 5 MB. Per Excel viene letto il primo foglio.
          <input type="file" accept=".xlsx,.csv" disabled={parsing} onChange={async event => {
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
          }} />
        </label>
        {parsing && <p role="status">Lettura del file…</p>}
        {fileError && <p role="alert">{fileError}</p>}
        {preview && <>
          <p role="status">{preview.file} · {preview.total} righe · {preview.duplicates.size} righe con email o partita IVA ripetuta nel file</p>
          <p className="text-label-2">Mostro {preview.rows.length} righe. L’anteprima resta nel browser. Puoi inviare le righe visualizzate al modello locale dalla sezione Analisi.</p>
          <div className="overflow-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead><tr><th className="p-2">Controllo</th>{preview.headers.map((value, i) => <th className="p-2" key={i} scope="col">{value}</th>)}</tr></thead>
              <tbody>{preview.rows.map((row, index) => <tr key={index} className="border-t">
                <td className="p-2">{preview.duplicates.has(index) ? 'Possibile doppione' : '—'}</td>
                {preview.headers.map((_, col) => <td className="p-2" key={col}>{row[col]?.slice(0, 300)}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
        </>}
      </section>
      <section className="space-y-4 rounded-2xl bg-[var(--fill)] p-5">
        <h2 className="text-lg font-semibold">Analisi commerciale</h2>
        <form className="grid gap-3" onSubmit={generateBrief}>
          <label className="grid gap-1">
            Dati da analizzare
            <select className="rounded-lg border p-2" value={briefSource} onChange={event => setBriefSource(event.target.value === 'search' ? 'search' : 'file')}>
              <option value="search">Ultimi risultati di ricerca</option>
              <option value="file">Righe visibili del file</option>
            </select>
          </label>
          <label className="grid gap-1">
            Cosa vuoi che prepari?
            <textarea className="rounded-lg border p-2" minLength={5} maxLength={1000} required value={instruction} onChange={event => setInstruction(event.target.value)} />
          </label>
          <Button type="submit" variant="filled" disabled={writing || (briefSource === 'search' ? !search.length : !preview)}>
            {writing ? 'Analisi in corso…' : 'Analizza con il modello locale'}
          </Button>
        </form>
        {briefError && <p role="alert">{briefError}</p>}
        {brief && <p className="whitespace-pre-wrap">{brief}</p>}
      </section>
    </div>
  );
}
