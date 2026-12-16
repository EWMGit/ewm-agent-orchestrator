import { knowledgeAnswer } from './robertoKnowledge.js';
import { srrGovernanceAnswer } from './robertoSrr.js';
import { intent } from './robertoIntent.js';
import { entities } from './srrData.js';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Pool } from 'pg';
import { z } from 'zod';
import { briefing } from './briefing.js';
import { romeDate } from './romeDate.js';

export const limit = 950;
const number = z.string().regex(/^[1-9]\d{6,14}$/);
export const settings = z
  .object({
    appSecret: z.string().min(24),
    verifyToken: z.string().min(32),
    senderId: z.string().regex(/^\d{6,25}$/),
    accessToken: z.string().min(32),
    recipients: z
      .array(number)
      .min(1)
      .max(4)
      .refine((a) => new Set(a).size === a.length),
    knowledgeRecipients: z.array(number).max(4).optional(),
    enableFreeOnly: z.literal(true),
    dedicatedUnbilledSender: z.literal(true),
    accountZone: z.literal('Europe/Rome'),
  })
  .strict()
  .refine(cfg => (cfg.knowledgeRecipients ?? []).every(n => cfg.recipients.includes(n)));
type Config = z.infer<typeof settings>;
export function readWhatsApp() {
  try {
    return settings.parse(JSON.parse(readFileSync('/run/ewm-crm/roberto.json', 'utf8')));
  } catch {
    return null;
  }
}
function digest(cfg: Config, s: string) {
  return createHmac('sha256', cfg.appSecret)
    .update(cfg.senderId + '|' + s)
    .digest('hex');
}
function period(at: Date) {
  return romeDate(at).slice(0, 7) + '-01';
}
export async function whatsappStatus(db: Pool, cfg: Config | null, at = new Date()) {
  const {
    rows: [row],
  } = await db.query(
    `SELECT halted,
    (SELECT state FROM roberto_wa_out ORDER BY created DESC LIMIT 1) AS last_state,
    (SELECT max(created) FROM roberto_wa_out WHERE state='delivered') AS last_delivery,
    (SELECT count(*)::int FROM roberto_wa_out WHERE period=$1) AS used,
    (SELECT count(*)::int FROM roberto_wa_out WHERE period=$1 AND state='delivered') AS delivered,
    (SELECT count(*)::int FROM roberto_wa_chat WHERE peer=ANY($2) AND consent_at IS NOT NULL AND
      (stopped_at IS NULL OR stopped_at<consent_at) AND last_in > $3::timestamptz - interval '23 hours 55 minutes') AS available
     FROM roberto_wa_guard`,
    [period(at), cfg?.recipients.map((n) => digest(cfg, n)) ?? [], at],
  );
  return { ...row, configured: !!cfg, limit, recipients: cfg?.recipients.length ?? 0 };
}

export const message = z.object({
  from: number,
  id: z.string().min(1).max(512),
  timestamp: z.string().regex(/^\d{10}$/),
  type: z.string(),
  text: z.object({ body: z.string().max(4096) }).optional(),
});
type Input = z.infer<typeof message>;
export async function incoming(db: Pool, cfg: Config, m: Input, at = new Date(), send = fetch) {
  if (!cfg.recipients.includes(m.from)) return;
  const peer = digest(cfg, m.from),
    stamp = new Date(Number(m.timestamp) * 1000);
  if (stamp > at) return;
  const cmd = m.type === 'text' ? m.text?.body.trim().toLowerCase() : '';
  const stop = ['stop', 'basta', 'disattiva', 'annulla'].includes(cmd ?? '');
  const start = cmd === 'attiva' && at.getTime() - stamp.getTime() < 86400000;
  await db.query(
    `INSERT INTO roberto_wa_chat(peer,last_in,consent_at,stopped_at)
    VALUES($1,$2,CASE WHEN $3 THEN $2::timestamptz END,CASE WHEN $4 THEN $2::timestamptz END)
    ON CONFLICT(peer) DO UPDATE SET last_in=greatest(roberto_wa_chat.last_in,excluded.last_in),
    consent_at=greatest(roberto_wa_chat.consent_at,excluded.consent_at),
    stopped_at=greatest(roberto_wa_chat.stopped_at,excluded.stopped_at)`,
    [peer, stamp, start, stop],
  );
  const knowledgeEnabled = cfg.knowledgeRecipients?.includes(m.from);
  if (stop) {
    await db.query('DELETE FROM roberto_wa_turn WHERE peer=$1 AND sent_at <= $2', [peer, stamp]);
    return;
  }
  if (at.getTime() - stamp.getTime() > 15 * 60000) return;
  let recentSrr = false;
  if (!start) {
    const consent = await db.query(
      `SELECT EXISTS (
        SELECT 1 FROM roberto_wa_out
        WHERE peer=$1 AND topic='srr' AND state IN ('accepted','delivered')
          AND created > $2::timestamptz - interval '30 minutes'
          AND created >= consent_at
      ) AS recent_srr FROM roberto_wa_chat
      WHERE peer=$1 AND consent_at IS NOT NULL AND (stopped_at IS NULL OR stopped_at<consent_at)`,
      [peer, at],
    );
    if (!consent.rowCount) return;
    recentSrr = consent.rows[0].recent_srr;
  }
  let customAnswer = start ? undefined : srrGovernanceAnswer(cmd ?? '', recentSrr);
  const greeting = /^(?:(?:ciao|salve|buongiorno|buonasera|ehi)(?:[,!\s]+roberto)?(?:[,!\s]+(?:come (?:stai|va)|tutto bene))?|come (?:stai|va)|tutto bene)[?!.\s]*$/iu.test(cmd ?? '');
  if (greeting) customAnswer = 'Ciao! Tutto bene, grazie. Dimmi pure come posso aiutarti. Scrivi AIUTO per vedere cosa puoi chiedermi.';
  const requestedHelp = /^(?:aiuto|help|comandi)[?!]*$/iu.test(cmd ?? '');
  if (requestedHelp) {
    customAnswer = [
      'Roberto · Comandi WhatsApp',
      'RIEPILOGO – aggiornamenti commerciali',
      'SCADENZE – gare vicine alla scadenza',
      'STATO – invii mensili',
      'ATTIVA – attiva gli avvisi',
      'STOP – disattiva gli avvisi',
      'AIUTO – mostra questi comandi',
      '',
      'Puoi chiedere «Chi c’è nella SRR di Enna?».',
      ...(knowledgeEnabled
        ? ['Puoi anche scrivere «Cerca Acme nel CRM», «Quali follow-up sono scaduti?» o chiedere di un dossier per nome o codice.']
        : []),
    ].join('\n');
  }
  const eventKey = 'reply-' + m.id;
  const question = m.type === 'text' ? m.text?.body.trim().slice(0, 1000) : undefined;
  const standard = /^(?:(?:roberto[, ]+)?(?:stato|riepilogo|scadenze)|(?:come siamo messi con le |stato |avanzamento )?srr(?: sicilia(?:ne)?)?)[?.!]*$/iu.test(cmd ?? '');
  let action: Action;
  let remember = false;
  if (!start && question && knowledgeEnabled && !standard && !customAnswer) {
    const event = digest(cfg, peer + '|' + eventKey);
    if ((await db.query('SELECT 1 FROM roberto_wa_out WHERE event_key=$1', [event])).rowCount) return;
    const previous = await db.query(
      `SELECT question, left(answer,360) AS answer FROM roberto_wa_turn
       WHERE peer=$1 AND sent_at>$2::timestamptz-interval '30 minutes'
         AND sent_at<=$2 AND event_key<>$3
       ORDER BY sent_at DESC,event_key LIMIT 5`, [peer,at,event],
    );
    customAnswer = await knowledgeAnswer(db, question, previous.rows.reverse(), at);
    action = 'knowledge';
    remember = true;
  } else {
    action = start ? 'welcome' : greeting ? 'greeting' : requestedHelp ? 'help' : customAnswer ? 'srr' : await intent(cmd ?? '');
    remember = !!(knowledgeEnabled && question && action === 'srr');
  }
  const key = action === 'help' && !requestedHelp ? 'help-' + romeDate(at) : eventKey;
  await notify(db, cfg, m.from, key, action, at, send, customAnswer, remember ? question : undefined);
}

type Action = 'greeting' | 'knowledge' | 'pending' | 'blocked' | 'srr' | 'welcome' | 'due' | 'status' | 'summary' | 'help' | 'noon' | 'evening' | 'morning';
async function body(db: Pool, action: Action, at: Date) {
  const hint = 'Scrivi AIUTO per vedere i comandi. STOP disattiva gli avvisi.';
  if (action === 'welcome')
    return 'Sono Roberto, assistente AI di EWM. Avvisi attivati, fino a tre al giorno. ' + hint;
  if (action === 'help') return 'Roberto · Posso rispondere su gare, SRR, pratiche bloccate e bozze CRM. Da qui non eseguo modifiche. ' + hint;
  if (action === 'status') {
    const s = await whatsappStatus(db, null, at);
    return (
      'Roberto · Con questa risposta abbiamo impegnato ' +
      (s.used + 1) +
      ' dei ' +
      limit +
      ' messaggi mensili condivisi. ' +
      hint
    );
  }
  if (action === 'srr') {
    const {rows:[r]}=await db.query('SELECT jsonb_array_length(results) AS done, finished FROM sales_srr WHERE id=1');
    return 'Roberto · SRR Sicilia. Ambiti esaminati '+(r?.done ?? 0)+' su '+entities.length+'. '+(r?.finished?'Prima ricognizione conclusa. ':'')+'Il conteggio indica le ricerche svolte. Per le cariche confermate consulta il dossier governance in Agents.';
  }
  const b = await briefing(db, at);
  if (action === 'pending') return 'Roberto · Hai '+b.pending+' proposte da valutare e '+b.drafts+' bozze CRM aperte. Puoi decidere in EWM Agents.';
  if (action === 'blocked') return 'Roberto · Ci sono '+b.blocked+' pratiche bloccate o con almeno tre tentativi. Mancano '+b.missing+' valutazioni finali.';
  if (action === 'noon' && !b.urgent) return;
  if (action === 'evening' && !b.pending && !b.drafts) return;
  if (action === 'noon' || action === 'due')
    return (
      'Roberto · Gare in scadenza oggi ' +
      b.urgent +
      ', entro dopodomani ' +
      b.due +
      ' in tutto. Verifica gli orari in EWM Agents.'
    );
  if (action === 'evening')
    return (
      'Roberto · A fine giornata restano ' +
      b.pending +
      ' proposte da valutare e ' +
      b.drafts +
      ' bozze CRM aperte. Le trovi in EWM Agents.'
    );
  return (
    'Roberto · ' +
    (action === 'morning' ? 'Buongiorno! ' : '') +
    'Riscontri da fonti ufficiali aggiornati nelle ultime 24 ore · '+b.changes+'. Gare entro dopodomani ' +
    b.due +
    ' (oggi ' +
    b.urgent +
    '). Proposte in attesa ' +
    b.pending +
    '. Bozze CRM aperte ' +
    b.drafts +
    '. ' +
    hint
  );
}

// Reserve before calling Meta. Ambiguous failures and lost acknowledgments
// consume a slot and are never retried. The singleton lock covers all workers.
async function reserve(db: Pool, peer: string, event: string, at: Date, topic: 'srr' | null) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT id FROM roberto_wa_guard FOR UPDATE');
    const result = await c.query(
      `INSERT INTO roberto_wa_out(event_key,peer,period,created,topic)
      SELECT $1,peer,$3,$4,$6 FROM roberto_wa_chat
      WHERE peer=$2 AND consent_at IS NOT NULL AND (stopped_at IS NULL OR consent_at>stopped_at)
      AND last_in > $4::timestamptz - interval '23 hours 55 minutes' AND last_in <= $4
      AND EXISTS(SELECT 1 FROM roberto_wa_guard WHERE NOT halted)
      AND (SELECT count(*) FROM roberto_wa_out WHERE period=$3)<$5
      ON CONFLICT DO NOTHING RETURNING event_key`,
      [event, peer, period(at), at, limit, topic],
    );
    await c.query('COMMIT');
    return result.rowCount === 1;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
async function notify(
  db: Pool,
  cfg: Config,
  to: string,
  key: string,
  action: Action,
  at: Date,
  send: typeof fetch,
  customAnswer?: string,
  rememberQuestion?: string,
) {
  if (!cfg.recipients.includes(to)) return;
  const peer = digest(cfg, to),
    event = digest(cfg, peer + '|' + key);
  const text = (customAnswer ?? await body(db, action, at))?.slice(0, 1800);
  if (!text || !(await reserve(db, peer, event, at, action === 'srr' ? 'srr' : null))) return;
  let id: string | null = null;
  let failure = "unconfirmed";
  try {
    const response = await send('https://graph.facebook.com/v27.0/' + cfg.senderId + '/messages', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + cfg.accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: text, preview_url: false },
      }),
    });
    if (response.status === 401 || response.status === 403) failure = 'authorization';
    else if (!response.ok) {
      const code = (await response.json()).error?.code;
      failure = code === 190 ? 'authorization' : response.status === 429 ? 'limited' : 'failed';
    }
    if (response.ok)
      id = z
        .string()
        .min(1)
        .parse((await response.json()).messages[0].id);
  } catch {
    /* No blind resend. */
  }
  await db.query('UPDATE roberto_wa_out SET state=$2,remote_id=$3 WHERE event_key=$1', [
    event,
    id ? 'accepted' : failure,
    id,
  ]);
  if (id && rememberQuestion) {
    await db.query(
      `INSERT INTO roberto_wa_turn(event_key,peer,sent_at,question,answer)
       SELECT $1,peer,$3,$4,$5 FROM roberto_wa_chat
       WHERE peer=$2 AND consent_at IS NOT NULL AND consent_at<=$3
         AND (stopped_at IS NULL OR consent_at>stopped_at)
       ON CONFLICT DO NOTHING`,
      [event,peer,at,rememberQuestion,text],
    );
  }
}
export async function scheduled(db: Pool, cfg: Config, at = new Date(), send = fetch) {
  await db.query("DELETE FROM roberto_wa_turn WHERE sent_at <= $1::timestamptz - interval '30 minutes'", [at]);
  const hour = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'Europe/Rome',
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
  const slots: Record<string, Action | undefined> = {
    '08:30': 'morning',
    '13:00': 'noon',
    '18:00': 'evening',
  };
  const action = slots[hour];
  if (!action) return;
  if (!(await whatsappStatus(db, cfg, at)).available) return;
  for (const n of cfg.recipients) await notify(db, cfg, n, romeDate(at) + '|' + action, action, at, send);
}
