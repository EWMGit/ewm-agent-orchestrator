import {Button} from '../ui';
import {useEffect,useState} from 'react';
import {api} from '../api/client';
type Card = {
  title:string;status?:string;
  relationship?:{last_activity?:string;next_due?:string;pending:number};
  timeline?:{kind:'event'|'activity';day:string;start_time:string|null;channel:string;title:string;status:string}[]|null;
  drafts:{kind:string;title:string;created:string}[];
};
export function ContactSummary({id,title,start}:{id:string;title:string;start:(event:string)=>void}){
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
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date());
  return <section className="space-y-1">
    <strong>Eco CRM · {detail.status||'Stato non indicato'}</strong>
    {r?<p>Ultimo aggiornamento attività {r.last_activity||'non indicato'} · {r.pending} follow-up aperti
      {r.pending>0?' · Prima scadenza '+(r.next_due||'da definire'):''}</p>:<p>Storico non disponibile.</p>}
    {detail.timeline==null?<p>Cronologia dettagliata non disponibile.</p>:
      !detail.timeline.length?<p>Nessuna attività o appuntamento nel periodo consultato.</p>:
      (['activity','event'] as const).map(kind=>{
        const entries=detail.timeline!.filter(t=>t.kind===kind);
        return entries.length>0&&<details key={kind} open>
          <summary>{kind==='activity'?'Ultime attività registrate':'Agenda · presenza da confermare'}</summary>
          {entries.map((t,i)=><p key={i}>{t.day.split('-').reverse().join('/')} {t.start_time} · {t.channel} · {t.title} {t.status&&'· '+t.status}
            {kind==='event'&&t.day<=today&&!/annull|cancell|rinviat|disdett/i.test(t.status)&&
              <Button onClick={()=>start([t.day,t.start_time,t.title].filter(Boolean).join(' · '))}>Si è svolto · racconta l’incontro</Button>}
          </p>)}
        </details>;
      })}
    {!!detail.drafts.length&&<details>
      <summary>Ultime bozze interne aperte · nessuna conferma di invio</summary>
      {detail.drafts.map((d,i)=><p key={i}>{new Date(d.created).toLocaleDateString('it-IT')} · {d.kind} · {d.title}</p>)}
    </details>}
  </section>;
}
