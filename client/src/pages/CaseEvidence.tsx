import {useState} from 'react';
import {api} from '../api/client';
import {Button} from '../ui';
type Evidence={
  evidence:string;
  sources:{title:string;url:string;description:string}[];
  previous?:string;
  research:string|null;
  technical:string|null;
  notice?:string;
  award?:string;
};
export function CaseEvidence({id}:{id:string}){
  const [detail,set]=useState<Evidence>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState(false);
  const code=detail?.notice||detail?.award;
  async function load(){
    wait(true);fail(false);
    try {set(await api.office<Evidence>({action:'caseEvidence',id}));}
    catch {fail(true);}
    finally {wait(false);}
  }
  if(!detail)return <Button disabled={busy} variant="gray" onClick={load}>
    {busy?'Caricamento…':error?'Riprova a leggere le fonti':'Controlla prove e fonti'}
  </Button>;
  return <section className="space-y-2 text-sm">
    <strong>Testo archiviato</strong>
    <p className="whitespace-pre-line">{detail.evidence||'Nessun estratto disponibile.'}</p>
    {detail.previous&&<details><summary>Primo estratto prima del riesame</summary><p className="whitespace-pre-line">{detail.previous}</p></details>}
    {code&&/^\d{1,8}-\d{4}$/.test(code)&&<a className="underline" target="_blank" rel="noreferrer"
      href={'https://ted.europa.eu/it/notice/'+code+'/pdf'}>Avviso TED · {code} · PDF</a>}
    {detail.sources.map((s,i)=><div key={i}>
      [{i+1}] {/^https:\/\//i.test(s.url)?
        <a href={s.url} target="_blank" rel="noreferrer" className="underline">{s.title}</a>:s.title}
      <p>{s.description}</p>
    </div>)}
    <details><summary>Analisi degli agenti da verificare</summary>
      <p>Laura · {detail.research || 'Assente'}</p>
      <p>Maria · {detail.technical || 'Assente'}</p>
    </details>
    <Button variant="gray" onClick={()=>set(undefined)}>Chiudi fonti</Button>
  </section>;
}
