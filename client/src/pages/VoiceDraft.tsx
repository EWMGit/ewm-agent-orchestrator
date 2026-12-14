import { useState } from 'react';
import { api } from '../api/client';
import { Button } from '../ui';

export function VoiceDraft({ insert, disabled, limit=800 }: { limit?: number; insert: (text: string) => void; disabled: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load(file: File) {
    setError('');
    if (!file.size || file.size > 1350000) {
      setError('Scegli un audio fino a 1,35 MB.');
      return;
    }
    setBusy(true);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('File non leggibile'));
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.readAsDataURL(file);
      });
      const result = await api.office<{text:string}>({action:'transcribe',data});
      setText(result.text);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Trascrizione non disponibile');
    } finally { setBusy(false); }
  }
  return <div className="space-y-2 rounded-xl bg-[var(--fill)] p-3">
    <label className="grid gap-2">
      <strong>Vocale in italiano · massimo 2 minuti e 1,35 MB</strong>
      <span>Elaborazione su ewm-server-02. Nessun aggiornamento automatico del CRM.</span>
      <input type="file" accept="audio/*,.opus,.ogg,.m4a,.webm" disabled={disabled || busy || !!text}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void load(file);
        }}/>
    </label>
    {busy && <p role="status">Trascrizione in corso…</p>}
    {error && <p role="alert">{error}</p>}
    {text && <>
      <textarea aria-label="Controlla la trascrizione" className="field w-full" rows={6}
        value={text} onChange={e=>setText(e.target.value)}/>
      <p>Controlla nomi, date e importi. {text.length}/{limit} caratteri.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={disabled || text.length>limit || !text.trim()} onClick={()=>{insert(text);setText('');}}>
          Usa trascrizione
        </Button>
        <Button variant="gray" onClick={()=>setText('')}>Scarta</Button>
      </div>
    </>}
  </div>;
}
