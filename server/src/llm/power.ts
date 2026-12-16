import { getConfig } from '../config.js';

type Phase = 'active' | 'unloading' | 'idle' | 'loading' | 'retry';
let phase: Phase = 'active';
let target = false;
let revision = 0;
let job: Promise<void> | undefined;
let wakeController: AbortController | undefined;
export const modelPower = () => phase;
export const modelBlocked = () => target || phase !== 'active';
export const powerRevision = () => revision;

export async function reconcile(sleep: boolean, warm: boolean, signal: AbortSignal, send = fetch) {
  const cfg = getConfig();
  if (cfg.SEED_DEFAULT_MISSION || cfg.OLLAMA_BASE_URL !== 'http://ollama:11434')
    throw Error('Nodo non dedicato');
  async function request(url: string, body?: object) {
    const res = await send(url, {
      method: body ? 'POST' : 'GET',
      signal,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw Error('Servizio modelli non disponibile');
    return res;
  }
  async function loaded() {
    const data = (await (await request(cfg.OLLAMA_BASE_URL + '/api/ps')).json()) as {
      models: { name: string }[];
    };
    return data.models.map((m) => m.name);
  }
  async function ollama() {
    if (!sleep && !warm) return true;
    const url = cfg.OLLAMA_BASE_URL + '/api/generate';
    if (sleep) {
      for (const model of await loaded())
        await (await request(url, { model, keep_alive: 0, stream: false })).json();
      return (await loaded()).length === 0;
    }
    const model = cfg.COMMERCIAL_CHAT_MODEL || cfg.DEFAULT_MODEL;
    if ((await loaded()).some((name) => name === model || name === model + ':latest')) return true;
    if (/cloud/i.test(model)) throw Error('Solo modelli locali');
    await (
      await request(url, {
        model,
        keep_alive: '30m',
        stream: false,
        options: { num_ctx: cfg.COMMERCIAL_CONTEXT, num_thread: 4 },
      })
    ).json();
    return (await loaded()).some((name) => name === model || name === model + ':latest');
  }
  const workers = [
    ...(cfg.COMMERCIAL_VOICE ? ['voice'] : []),
    ...(cfg.COMMERCIAL_EMBED_MODEL === 'ewm-e5-local' ? ['semantics'] : []),
  ];
  const checks = await Promise.allSettled([
    ollama(),
    ...workers.map(async (name) => {
      const response = await request('http://' + name + ':8081/' + (sleep ? 'sleep' : 'wake'), {});
      return (await response.text()) === (sleep ? 'idle' : 'ready');
    }),
  ]);
  if (checks.some((c) => c.status === 'rejected')) throw Error('Controllo modelli non riuscito');
  return checks.every((c) => c.status === 'fulfilled' && c.value);
}

let warmNext = false;
function refresh() {
  if (job) return;
  const version = revision;
  const ctrl = (wakeController = new AbortController());
  const sleep = target;
  const warm = warmNext;
  job = reconcile(sleep, warm, AbortSignal.any([ctrl.signal, AbortSignal.timeout(warm ? 120000 : 12000)]))
    .then((ok) => {
      if (version !== revision) return;
      if (ok) {
        phase = sleep ? 'idle' : 'active';
        warmNext = false;
      } else phase = sleep ? 'unloading' : 'loading';
    })
    .catch(() => {
      if (version === revision) phase = 'retry';
    })
    .finally(() => {
      job = undefined;
      if (version !== revision) refresh();
      else if (phase === 'loading' || phase === 'unloading') setTimeout(refresh, 2000).unref();
    });
}
export function setPower(paused: boolean, boot = false) {
  if (getConfig().SEED_DEFAULT_MISSION) return;
  if (!boot && paused === target) return;
  revision++;
  target = paused;
  warmNext = !paused && !boot;
  phase = paused ? 'unloading' : 'loading';
  wakeController?.abort();
  refresh();
  if (boot) setInterval(refresh, 15000).unref();
}
