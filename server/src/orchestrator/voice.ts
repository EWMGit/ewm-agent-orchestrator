import {modelBlocked} from '../llm/power.js';
import { z } from 'zod';
export const voiceInput = z.object({
  action: z.literal('transcribe'),
  data: z.string().min(16).max(1800000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();
let busy = false;
export async function transcript(data: string, send = fetch) {
  if(modelBlocked())throw Error('Voce sospesa');
  const audio = Buffer.from(data, 'base64');
  if (audio.toString('base64') !== data || audio.length > 1350000)
    throw Error('Audio non valido');
  if (busy) throw Error('Trascrizione occupata');
  busy = true;
  try {
    const response = await send('http://voice:8080/voice', {
      method:'POST', body:audio, redirect:'error', signal:AbortSignal.timeout(85000),
      headers:{'Content-Type':'application/octet-stream'},
    });
    if (response.status === 413) throw Error('Oltre due minuti');
    if (!response.ok) throw Error('Audio non leggibile');
    const {text} = z.object({text:z.string().trim().min(1).max(12000)}).parse(await response.json());
    return text;
  } finally { busy = false; }
}

let ready: 'starting'|'passed'|'review'|'unavailable' = 'starting';
export function voiceCheck(){return ready;}
export function monitorVoice() {
  let failures = 0;
  async function check() {
    if(modelBlocked())return;
    try {
      const response = await fetch('http://voice:8080/ready',{
        redirect:'error', signal:AbortSignal.timeout(3000)
      });
      if(!response.ok)throw Error();
      const {check}=z.object({check:z.enum(['passed','review','unavailable'])}).parse(await response.json());
      ready=check;
      failures=0;
    } catch {
      if (++failures>=5) ready='unavailable';
    }
  }
  void check();
  setInterval(check,20000).unref();
}
