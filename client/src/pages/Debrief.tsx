import {useState} from 'react';
import {api} from '../api/client';
import {Button,Banner} from '../ui';
import {VoiceDraft} from './VoiceDraft';
import type {Seed} from './CrmProposal';

const labels={esito:'Esito',richieste:'Richieste del cliente',impegni:'Impegni',daChiarire:'Da chiarire',daVerificare:'Da verificare'};
type Group=keyof typeof labels;
export function Debrief({voice,prepare}:{voice:boolean;prepare:(s:Seed)=>void}) {
  const [text,setText]=useState('');
  const [note,setNote]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [query,setQuery]=useState('');
  async function extract(){
    setBusy(true);setError('');setNote('');
    try {
      const result=await api.office<Record<Group,string[]>>({action:'debrief',text});
      setNote((Object.keys(labels) as Group[]).filter(key=>result[key]?.length)
        .map(key=>labels[key]+'\n'+result[key].map(line=>'• '+line).join('\n')).join('\n\n'));
    } catch (e){setError(e instanceof Error?e.message:'Riepilogo non disponibile');}
    finally {setBusy(false);}
  }
  return <section className="space-y-3 rounded-xl bg-[var(--fill)] p-4">
    <strong>Roberto · Come è andato l’incontro?</strong>
    <p>Scrivi il resoconto. Rimane in questa schermata fino a quando prepari la nota o cambi sezione.</p>
    {voice && <VoiceDraft disabled={busy||!!text} insert={setText} limit={4000}/>}
    <textarea className="field w-full" aria-label="Resoconto originale" rows={5} maxLength={4000}
      disabled={busy} value={text} placeholder="Chi hai incontrato? Cosa avete concordato e per quando?"
      onChange={e=>{setText(e.target.value);setNote('');setError('');}}/>
    <Button disabled={busy||text.trim().length<5||!!note} onClick={extract}>
      {busy?'Roberto sta leggendo…':'Organizza il resoconto'}
    </Button>
    {error&&<Banner kind="error">{error}</Banner>}
    {!!note&&<>
      <p>Verifica gli estratti con il testo originale, soprattutto negazioni, cifre e date. Correggi la bozza prima di scegliere il contatto.</p>
      <textarea className="field w-full" aria-label="Bozza della nota" rows={8} value={note} onChange={e=>setNote(e.target.value)}/>
      <input className="field w-full" aria-label="Cerca contatto" placeholder="Nome o azienda da cercare nel CRM" maxLength={160} value={query} onChange={e=>setQuery(e.target.value)}/>
      {note.length>3000&&<p>Riduci la nota a 3.000 caratteri.</p>}
      <Button disabled={query.trim().length<2||!note.trim()||note.length>3000}
        onClick={()=>prepare({kind:'note',title:'Resoconto incontro',body:note,name:query.trim()})}>
        Prepara nota e scegli il contatto
      </Button>
    </>}
  </section>;
}
