import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Button } from '../ui';
export type Upkeep = {
  companies: number;
  confirmed: number;
  hints: number;
  changes: number;
  gaps: number;
  queued: number;
  reused: number;
  reclassified: number;
  parked: number;
  last: string | null;
};
type Entry = {
  state: string;
  summary: string | null;
  source?: string;
  citation?: string;
  recorded: string;
};
type Work = Entry & {
  kind: 'lei' | 'document' | 'crm';
  ref: string;
  checked: string | null;
  due: string | null;
  history: Entry[] | null;
};
type Page = {
  rows: { label: string; company: string; items: Work[]; previous: string[] | null }[];
  more: boolean;
};
const label: Record<string, string> = {
  confirmed: 'Riscontro documentato',
  hint: 'Identità da confermare',
  gap: 'Dato mancante',
  unavailable: 'Fonte non disponibile',
  queued: 'In coda',
};
const owner = { document: 'Maria · Avvisi e requisiti', lei: 'Laura · GLEIF', crm: 'Mimmo · Eco CRM' };
const stamp = (v: string) =>
  new Date(v).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
const box = 'rounded-xl bg-[var(--fill)] p-4 space-y-3 break-words';
function EntryText({ e }: { e: Entry }) {
  return (
    <div className="space-y-1">
      {e.summary && <p>{e.summary}</p>}
      {e.citation && <blockquote className="border-l-2 pl-3 text-sm text-label-2">{e.citation}</blockquote>}
      {e.source?.startsWith('https://') ? (
        <a className="text-sm underline" href={e.source} target="_blank" rel="noreferrer">
          Apri fonte ↗
        </a>
      ) : (
        <small>{e.source}</small>
      )}
    </div>
  );
}
export function CompanyCards({
  stats,
  open,
  decide,
}: {
  stats: Upkeep;
  open: boolean;
  decide: () => void;
}) {
  const [field, setField] = useState(''),
    [params, load] = useState({ q: '', offset: 0 }),
    [page, set] = useState<Page>(),
    [error, fail] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    set(undefined);
    fail(false);
    void api
      .office<Page>({ action: 'companyCards', ...params })
      .then((x) => {
        if (active) set(x);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [open, params]);
  return (
    <>
      <section className={box} aria-label="Manutenzione commerciale">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>Roberto · Schede azienda</strong>
          <small>
            {stats.last ? 'Ultimo controllo ' + stamp(stats.last) : 'Primo controllo in attesa'}
          </small>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            [stats.companies, 'Aziende'],
            [stats.changes, 'Riscontri nuovi o aggiornati in 24 ore'],
            [stats.queued, 'Controlli in coda'],
            [stats.reused, 'Letture TED riutilizzate'],
          ].map(([n, k]) => (
            <div key={k}>
              <strong className="block text-2xl">{n}</strong>
              <span className="text-sm">{k}</span>
            </div>
          ))}
        </div>
        <p>
          {stats.confirmed} riscontri documentati · {stats.hints} corrispondenze CRM da confermare ·{' '}
          {stats.gaps} verifiche aperte, di cui {stats.parked} ferme dopo due tentativi.
        </p>
        <p className="text-sm text-label-2">
          {stats.reclassified} richieste di ricerca precedenti conservate nelle schede. Nessuna approvazione
          automatica.
        </p>
        <Button onClick={decide}>{open ? 'Vedi le decisioni' : 'Cerca nelle schede'}</Button>
      </section>
      {open && (
        <>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              load({ q: field.trim(), offset: 0 });
            }}
          >
            <input
              className="field min-w-0 flex-1"
              aria-label="Nome azienda"
              maxLength={180}
              placeholder="Cerca per denominazione"
              value={field}
              onChange={(e) => setField(e.target.value)}
            />
            <Button type="submit">Cerca</Button>
            <Button
              type="button"
              onClick={() => {
                setField('');
                load({ q: '', offset: 0 });
              }}
            >
              Tutte
            </Button>
          </form>
          <small>
            Raggruppate per denominazione. Eventuali omonimi restano da verificare. Il CRM è in sola
            lettura.
          </small>
          {!page ? (
            <p role="status">
              {error ? 'Schede non disponibili. Ripeti la ricerca.' : 'Caricamento schede…'}
            </p>
          ) : (
            <>
              {!page.rows.length && <p>Nessuna scheda trovata.</p>}
              {page.rows.map((c) => (
                <details key={c.label} className={box}>
                  <summary className="cursor-pointer">
                    <strong>{c.company}</strong> · {c.items.filter((i) => i.state === 'confirmed').length}{' '}
                    riscontri · {c.items.filter((i) => i.state === 'queued').length} in coda
                  </summary>
                  {c.items.map((i) => (
                    <article key={i.kind + i.ref} className="space-y-2 border-t pt-3">
                      <strong>
                        {owner[i.kind]} {i.ref}
                      </strong>
                      <p className="text-sm">
                        {label[i.state]}
                        {i.checked ? ' · ' + stamp(i.checked) : ''}
                      </p>
                      <EntryText e={i} />
                      <small>
                        {i.due ? 'Prossimo controllo dal ' + stamp(i.due) : 'In attesa di nuovi elementi'}
                      </small>
                      {!!i.history?.length && i.history.length > 1 && (
                        <details>
                          <summary className="cursor-pointer">Variazioni precedenti</summary>
                          {i.history.slice(i.state === 'queued' ? 0 : 1).map((h) => (
                            <div key={h.recorded}>
                              <small>{stamp(h.recorded)}</small>
                              <EntryText e={h} />
                            </div>
                          ))}
                        </details>
                      )}
                    </article>
                  ))}
                  {!!c.previous?.length && (
                    <details>
                      <summary className="cursor-pointer">Proposte di ricerca storiche</summary>
                      {c.previous.map((v, k) => (
                        <p key={k}>{v}</p>
                      ))}
                    </details>
                  )}
                </details>
              ))}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  disabled={!params.offset}
                  onClick={() => load({ ...params, offset: params.offset - 10 })}
                >
                  Indietro
                </Button>
                Pagina {params.offset / 10 + 1}
                <Button
                  disabled={!page.more}
                  onClick={() => load({ ...params, offset: params.offset + 10 })}
                >
                  Avanti
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
