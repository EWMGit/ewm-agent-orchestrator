import { z } from 'zod';
export const voiceInput = z.object({
  action: z.literal('transcribe'),
  data: z.string().min(16).max(1800000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();
let busy = false;
export async function transcript(data: string, send = fetch) {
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
