import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Button } from '../ui';

const roles = [
  'Coordinamento commerciale',
  'Ricerca aziende e opportunità',
  'Analisi gare e capitolati',
  'Gestione CRM e follow-up',
  'Verifica finale',
];
const date = (value: string) => new Date(value).toLocaleString('it-IT');

export function CommercialQueue() {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.cases>>>();
  const [company, setCompany] = useState('');
  const [evidence, setEvidence] = useState('');
  const [weekly, setWeekly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  async function refresh() {
    try {
      setData(await api.cases());
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => clearInterval(timer);
  }, []);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Operazione non riuscita');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4 rounded-2xl bg-[var(--fill)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Coda commerciale</h2>
        {data && (
          <Button disabled={busy || offline} onClick={() => act(data.paused ? api.resume : api.pause)}>
            {data.paused ? 'Avvia Orchestrator' : 'Metti in pausa Orchestrator'}
          </Button>
        )}
      </div>
      <p className="text-label-2">
        {offline
          ? 'Connessione interrotta. Dati da aggiornare.'
          : !data
            ? 'Caricamento…'
            : data.paused
              ? 'Nodo in pausa. Le pratiche resteranno in coda.'
              : 'Nodo attivo. Un passaggio alla volta, secondo le risorse disponibili.'}{' '}
        Solo proposte interne, senza invii o modifiche al CRM.
      </p>
      {data?.stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['Cicli completati', data.stats.done],['Di cui da ricerca autonoma',data.stats.automatic],['Pratiche aperte',data.stats.pending],['Bloccate',data.stats.blocked]].map(([label,count])=>
            <div key={label} className="rounded-xl border p-3"><strong className="block text-2xl">{count}</strong>{label}</div>)}
        </div>
      )}
      {data?.discovery && (
        <div className="space-y-2 rounded-xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">
              Ricerca autonoma · {data.discovery.enabled ? 'Abilitata' : 'Disattivata'}
            </h3>
            <Button
              disabled={busy || offline}
              onClick={() => act(() => api.discovery(!data.discovery?.enabled))}
            >
              {data.discovery.enabled ? 'Ferma ricerca' : 'Avvia ricerca autonoma'}
            </Button>
          </div>
          <p className="text-sm">
            A coda libera cerca nel registro GLEIF aziende italiane attive con codice LEI nel settore
            ambientale. Al massimo una nuova pratica ogni 6 ore. Le attività effettive e le gare vanno
            verificate.
          </p>
          {data.discovery.enabled && data.stats && <Button disabled={busy || offline || data.paused || Date.parse(data.discovery.next_run)<=Date.now()} onClick={()=>act(api.searchNow)}>Anticipa la prossima ricerca</Button>}
          {data.discovery.outcome && <p className="text-sm">{data.discovery.outcome}</p>}
          {data.discovery.enabled && (
            <p className="text-sm text-label-2">
              {data.paused
                ? 'In attesa della ripresa del nodo'
                : Date.parse(data.discovery.next_run)<=Date.now() ? 'Ricerca prevista appena la coda e le risorse sono libere' : 'Prossima ricerca a partire dal ' + date(data.discovery.next_run)}
            </p>
          )}
        </div>
      )}
      <ol className="grid gap-2 sm:grid-cols-5">
        {roles.map((role, i) => (
          <li className="rounded-xl border p-3 text-sm" key={role}>
            <strong>{i + 1}</strong>
            <br />
            {role}
          </li>
        ))}
      </ol>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await api.addCase(company, evidence, weekly);
            setCompany('');
            setEvidence('');
            setWeekly(false);
          });
        }}
      >
        <label className="grid gap-1">
          Ragione sociale pubblica · inviata al registro GLEIF
          <input
            required
            minLength={2}
            maxLength={120}
            className="rounded-lg border p-2"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
          />
        </label>
        <label className="grid gap-1">
          Estratto di gara o contesto facoltativo · resta sul server
          <textarea
            rows={3}
            maxLength={1800}
            className="rounded-lg border p-2"
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            placeholder="Incolla requisiti, data e riferimento. I link non vengono aperti."
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label>
            <input type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} /> Ripeti
            ogni 7 giorni con lo stesso estratto
          </label>
          <Button type="submit" variant="filled" disabled={busy || offline || !data}>
            Aggiungi alla coda
          </Button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {data?.cases.length === 0 && <p>Nessuna pratica in coda.</p>}
      {data?.cases.map((item) => (
        <details key={item.id} className="space-y-3 rounded-xl border p-3">
          <summary className="cursor-pointer break-words">
            <strong>{item.company}</strong> · {item.step}/5 ·{' '}
            {item.error || roles[item.step] || 'Da esaminare'} · {date(item.updated)}
          </summary>
          {item.evidence && <p className="whitespace-pre-wrap break-words">{item.evidence}</p>}
          {item.notes.map((note, i) => (
            <div key={i}>
              <strong>{roles[i]}</strong>
              <p className="whitespace-pre-wrap break-words">{note}</p>
              {i === 1 &&
                (item.sources.length ? (
                  item.sources.map((s) => (
                    <a
                      key={s.url}
                      className="block underline"
                      target="_blank"
                      rel="noopener noreferrer"
                      href={s.url}
                    >
                      {s.title} · {s.description}
                    </a>
                  ))
                ) : (
                  <p>Nessun risultato GLEIF. Il registro include solo aziende con LEI.</p>
                ))}
            </div>
          ))}
          {item.error &&
            (item.attempts >= 3 ? (
              <Button disabled={busy} onClick={() => act(() => api.editCase(item.id, 'retry'))}>
                Riprova il passaggio
              </Button>
            ) : (
              <p>Nuovo tentativo dopo {date(item.due)}</p>
            ))}
          {item.weekly && (
            <div>
              {item.step === 5 && <p>Prossima verifica dal {date(item.due)}</p>}
              <Button disabled={busy} onClick={() => act(() => api.editCase(item.id, 'stop'))}>
                Disattiva ripetizione
              </Button>
            </div>
          )}
        </details>
      ))}
    </section>
  );
}
