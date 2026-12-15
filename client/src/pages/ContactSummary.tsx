import {useEffect,useState} from 'react';
import {api} from '../api/client';
type Card = {
  title:string;status?:string;
  relationship?:{last_activity?:string;next_due?:string;pending:number};
  drafts:{kind:string;title:string;created:string}[];
};
export function ContactSummary({id,title}:{id:string;title:string}){
  const [detail,set]=useState<Card|null>();
  useEffect(()=>{
    let active=true;
    void api.office<Card>({action:'contactSummary',id})
      .then(card=>{if(active)set(card.title===title?card:null);})
      .catch(()=>{if(active)set(null);});
    return ()=>{active=false;};
  },[id,title]);
  if(!detail)return <p>{detail===null?'Riepilogo non disponibile. Ricontrolla la scheda prima di procedere.':'Lettura della relazione…'}</p>;
  const r=detail.relationship;
  return <section className="space-y-1">
    <strong>Eco CRM · {detail.status||'Stato non indicato'}</strong>
    {r?<p>Ultima attività {r.last_activity||'non indicata'} · {r.pending} follow-up aperti
      {r.pending>0?' · Prima scadenza '+(r.next_due||'da definire'):''}</p>:<p>Storico non disponibile.</p>}
    {!!detail.drafts.length&&<details>
      <summary>Ultime bozze interne aperte · nessuna conferma di invio</summary>
      {detail.drafts.map((d,i)=><p key={i}>{new Date(d.created).toLocaleDateString('it-IT')} · {d.kind} · {d.title}</p>)}
    </details>}
  </section>;
}
