import { readFileSync } from 'node:fs';
import { getConfig } from '../config.js';
import { setPower } from './power.js';
import { ollamaClient } from './ollamaClient.js';

export function decodeSignal(raw: string, now = Date.now()) {
  const data = JSON.parse(raw);
  if (
    typeof data.loaded !== 'boolean' ||
    !Number.isInteger(data.at) ||
    Math.abs(data.at * 1000 - now) > 30000
  )
    return 'unknown';
  return data.loaded ? 'loaded' : 'free';
}
let signal: 'loaded' | 'free' | 'unknown' = 'unknown';
let enabled = false,
  manual = false,
  held = false;
let freeFrom = 0;
export const lmStatus = () => ({ lm: signal, held });
export function holdForLM(priority: boolean, state: string, alreadyHeld: boolean, freeMs: number) {
  return priority && (state !== 'free' || (alreadyHeld && freeMs < 12000));
}
function sync(boot = false) {
  if (getConfig().SEED_DEFAULT_MISSION) return;
  try {
    signal = decodeSignal(readFileSync('/run/ewm-crm/lm-state.json', 'utf8'));
  } catch {
    signal = 'unknown';
  }
  if (signal !== 'free') freeFrom = 0;
  else if (!freeFrom) freeFrom = Date.now();
  const next = holdForLM(enabled, signal, held, Date.now() - freeFrom);
  const stop = manual || next;
  setPower(stop, boot);
  if (next && !held) ollamaClient.abortActive();
  held = next;
}
export function configurePriority(settings: { paused: boolean; lm_priority: boolean }, boot = false) {
  manual = settings.paused;
  enabled = settings.lm_priority;
  sync(boot);
  if (boot) setInterval(() => sync(), 2000).unref();
}
