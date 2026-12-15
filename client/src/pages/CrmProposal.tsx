import type {MeetingContext} from './Debrief';
import {ContactSummary} from './ContactSummary';
import { useState } from 'react';
import { api } from '../api/client';
import { Button, Banner } from '../ui';
type Contact = {
  id: string;
  title: string;
  kind?: string;
  email?: string;
  company?: string;
  status?: string;
};
export type Seed = {
  name: string;
  kind?: keyof typeof kinds;
  title?: string;
  contactId?: string;
  priority?: string;
  due?: string;
  start?: string;
  end?: string;
  type?: string;
  contact?: Contact;
  body?: string;
  id?: string;
};
const kinds = {
  task: 'Task',
  deal: 'Apri trattativa',
  manage: 'Riprogramma o chiudi follow-up',
  compose: 'Prepara email',
  whatsapp: 'Prepara WhatsApp',
  calendar: 'Appuntamento Google Calendar',
  followup: 'Follow-up',
  note: 'Nota',
  contact: 'Nuovo contatto',
  email: 'Modifica email',
  phone: 'Modifica telefono',
};
export function CrmProposal({ seed,startMeeting }: { seed: Seed;startMeeting:(m:MeetingContext)=>void }) {
  const [id] = useState(() => seed.id || crypto.randomUUID());
  const [query, search] = useState(seed.name.slice(0, 160)),
    [results, list] = useState<Contact[]>(),
    [contact, choose] = useState(
      seed.contact ?? (seed.contactId ? { id: seed.contactId, title: seed.name } : undefined),
    );
  const [kind, pick] = useState<keyof typeof kinds>(seed.kind ?? 'task'),
    [title, label] = useState(
      seed.title ?? (seed.name ? ('Verifica commerciale · ' + seed.name).slice(0, 240) : ''),
    ),
    [body, write] = useState(seed.body?.slice(0, 3000) || '');
  const [priority, rank] = useState(seed.priority ?? 'Media'),
    [due, schedule] = useState(seed.due ?? ''),
    [type, group] = useState(seed.type ?? 'Azienda'),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const [start, begin] = useState(seed.start || '09:00'),
    [end, finish] = useState(seed.end || '09:30');
  const managing = kind === 'manage',
    calendar = kind === 'calendar',
    outbound = kind === 'compose' || kind === 'whatsapp',
    noTitle = managing || kind === 'whatsapp';
  const adding = kind === 'contact',
    editing = kind === 'email' || kind === 'phone',
    timed = kind === 'task' || kind === 'followup';
  const payload = {
    id,
    kind,
    contact: adding ? null : contact?.id,
    name: adding ? query.trim() : contact?.title,
    title: adding || noTitle ? '' : title.trim(),
    body: editing || managing ? '' : body.trim(),
    due: (calendar || timed) && due ? due : null,
    ...(calendar ? { start, end } : {}),
    priority,
    type,
  };
  return (
    <div className="space-y-4">
      <p>
        Seleziona la scheda corretta. La proposta si apre in Eco CRM per la conferma personale. Gli agenti
        possono solo leggere il CRM.
      </p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          choose(undefined);
          fail('');
          wait(true);
          list(undefined);
          try {
            const r = await api.commercialCrmSearch(query.trim());
            list(r.results as Contact[]);
          } catch {
            fail('Ricerca non riuscita. Riprova prima di preparare la proposta.');
          } finally {
            wait(false);
          }
        }}
      >
        <input
          required
          minLength={2}
          maxLength={160}
          className="field"
          placeholder="Nome, azienda o email"
          disabled={busy}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            list(undefined);
            choose(undefined);
          }}
        />
        <Button disabled={busy || query.trim().length < 2} type="submit">
          {busy ? 'Ricerca…' : 'Cerca in Eco CRM'}
        </Button>
      </form>
      {error && <Banner kind="error">{error}</Banner>}
      {results && !contact && (
        <>
          <p>
            {results.length
              ? results.length + ' risultati · massimo 20. Seleziona un contatto.'
              : 'Nessuna corrispondenza. Puoi proporre un nuovo contatto.'}
          </p>
          {results.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
              <span>
                <strong>{r.title}</strong> ·{' '}
                {[r.kind, r.company, r.email, r.status].filter(Boolean).join(' · ')}
                <br />
                <small>{r.id}</small>
              </span>
              <Button
                disabled={!r.id}
                onClick={() => {
                  choose(r);
                  if (adding) pick('task');
                }}
              >
                Seleziona
              </Button>
            </div>
          ))}
        </>
      )}
      {contact && (
        <div className="rounded-xl bg-[var(--fill)] p-4">
          <strong>{contact.title}</strong> ·{' '}
          {[contact.kind, contact.company, contact.email].filter(Boolean).join(' · ')}
          <br />
          <small>{contact.id}</small>
          <ContactSummary key={contact.id} id={contact.id} title={contact.title} start={event=>{
            if((body||title!==('Verifica commerciale · '+contact.title).slice(0,240))&&!window.confirm('Lasciare la proposta corrente e aprire il resoconto? Le modifiche non salvate andranno perse.'))return;
            startMeeting({contact,event});
          }}/>
        </div>
      )}
      {(contact || results || adding) && (
        <form
          method="post"
          target="_blank"
          rel="noopener"
          action="https://crm.ewm.ct.it/agents/incoming"
          className="grid gap-3"
        >
          <input type="hidden" name="draft" value={JSON.stringify(payload)} />
          <label>
            Operazione
            <select
              className="field"
              value={kind}
              onChange={(e) => {
                const k = e.target.value as keyof typeof kinds;
                if ((k === 'compose' || k === 'whatsapp') && !outbound) {
                  write('');
                  label('');
                }
                pick(k);
                if (editing || k === 'email' || k === 'phone') label('');
              }}
            >
              {Object.entries(kinds).map(([v, n]) => (
                <option key={v} value={v} disabled={v === 'contact' ? !!contact : !contact}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {adding ? (
            <>
              <p>
                Nuova scheda per <strong>{query}</strong>. Controlla che la ricerca contenga il nome completo.
              </p>
              <select className="field" value={type} onChange={(e) => group(e.target.value)}>
                <option>Azienda</option>
                <option>Persona</option>
              </select>
            </>
          ) : noTitle ? null : (
            <label>
              {kind === 'compose'
                ? 'Oggetto email'
                : kind === 'email'
                  ? 'Nuova email'
                  : kind === 'phone'
                    ? 'Nuovo telefono'
                    : 'Titolo'}
              <input
                className="field"
                required
                type={kind === 'email' ? 'email' : 'text'}
                maxLength={kind === 'phone' ? 60 : 240}
                value={title}
                onChange={(e) => label(e.target.value)}
              />
            </label>
          )}
          {managing && (
            <p>
              Scegli il follow-up aperto e la nuova scadenza oppure la chiusura nella schermata di Eco CRM.
            </p>
          )}
          {outbound && (
            <p>
              Controlla il testo destinato al cliente. Rimuovi le note interne. Eco CRM usa il recapito del
              contatto selezionato. Invio manuale dall’app.
            </p>
          )}
          {calendar && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label>
                Data
                <input
                  className="field"
                  type="date"
                  required
                  value={due}
                  onChange={(e) => schedule(e.target.value)}
                />
              </label>
              <label>
                Inizio · Roma
                <input
                  className="field"
                  type="time"
                  required
                  value={start}
                  onChange={(e) => begin(e.target.value)}
                />
              </label>
              <label>
                Fine · Roma
                <input
                  className="field"
                  type="time"
                  required
                  value={end}
                  onChange={(e) => finish(e.target.value)}
                />
              </label>
              {end <= start && <p>L’orario finale deve essere successivo all’inizio.</p>}
            </div>
          )}
          {!editing && !managing && (
            <label>
              Testo
              <textarea
                className="field"
                rows={5}
                maxLength={3000}
                value={body}
                onChange={(e) => write(e.target.value)}
              />
            </label>
          )}
          {timed && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Scadenza
                <input
                  className="field"
                  type="date"
                  required={kind === 'followup'}
                  value={due}
                  onChange={(e) => schedule(e.target.value)}
                />
              </label>
              <label>
                Priorità
                <select className="field" value={priority} onChange={(e) => rank(e.target.value)}>
                  {['Bassa', 'Media', 'Alta', 'Urgente'].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <Button
            type="submit"
            disabled={
              busy ||
              (!adding && !contact) ||
              (!adding && !noTitle && !title.trim()) ||
              (calendar && end <= start) ||
              (outbound && !body.trim())
            }
          >
            Apri anteprima in Eco CRM
          </Button>
          <small>
            Il salvataggio richiede la conferma su crm.ewm.ct.it entro 15 minuti. Nessun messaggio verrà
            inviato.
          </small>
        </form>
      )}
    </div>
  );
}
