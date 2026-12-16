import { getConfig } from '../config.js';
import { ollamaClient } from '../llm/ollamaClient.js';
import { modelBlocked } from '../llm/power.js';
import { lmStatus } from '../llm/priority.js';

const choices = ['summary','due','status','srr','pending','blocked','help'] as const;
type Intent = typeof choices[number];
let busy = false;
async function local(question: string) {
  if (busy || modelBlocked() || lmStatus().held) return 'help';
  const cfg = getConfig();
  if (cfg.SEED_DEFAULT_MISSION || !['ollama','localhost','127.0.0.1'].includes(new URL(cfg.OLLAMA_BASE_URL).hostname)) return 'help';
  busy = true;
  try {
    const result = await ollamaClient.chat({
      model: cfg.COMMERCIAL_CHAT_MODEL || cfg.DEFAULT_MODEL, numCtx: 2048, numThread: 8, numPredict: 14, think: false,
      temperature: 0, timeoutMs: 6500, transientRetries: 0,
      format: {type:'string',enum:[...choices]},
      messages: [
        {role:'system',content:'Classifica la domanda. summary = andamento commerciale o novità. due = gare in scadenza. status = budget messaggi. srr = avanzamento ricerca SRR Sicilia. pending = bozze CRM e decisioni. blocked = pratiche bloccate. help = altro, istruzioni o richieste di modifica. Restituisci solo la categoria JSON.'},
        {role:'user', content:question}
      ]
    });
    return JSON.parse(result.message.content);
  } finally { busy = false; }
}
export async function intent(question:string, infer=local):Promise<Intent> {
  const q = question.trim().toLowerCase();
  if (!q || q.length>500 || /\b(invia|manda|scrivi|modifica|elimina|approva|aggiorna|cancella|crea|assegna|contatta|stop|attiva|disattiva)\b/.test(q)) return 'help';
  if (/\b(srr|ssr)\b/.test(q)) return 'srr';
  if (/\b(scad\w*|gare|bandi|urgenze)\b/.test(q)) return 'due';
  if (/\b(bozze|approvazioni|crm|decisioni|proposte)\b/.test(q)) return 'pending';
  if (/\b(bloccat\w*|ferme|intoppi)\b/.test(q)) return 'blocked';
  if (/\b(stato|messaggi|quota)\b/.test(q)) return 'status';
  if (/\b(riepilogo|novità|riassunto|situazione|aggiornamenti)\b/.test(q)) return 'summary';
  try {
    const value = await infer(q);
    if (choices.includes(value)) return value;
  } catch { /* Offline or paused. */ }
  return 'help';
}
