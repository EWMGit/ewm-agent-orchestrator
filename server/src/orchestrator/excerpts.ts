const marker='\nEstratto avviso TED (non capitolato integrale)\n';
const categories=[
  /rettific|revocat|annullat|sospes|prorog|modifica dell.avviso/i,
  /termine per il ricevimento|scadenza|data limite/i,
  /aggiudicatar|vincitor|contraente|offerente|raggruppamento/i,
  /numero del lotto|identificativo del lotto|durata|data di inizio|fine del contratto/i,
  /rfid|tarip|pesatur|software|gestionale|digitalizz|tracciabilit|informatizz|arera|contact.center/i,
  /centro (comunale )?di raccolta|porta a porta|spazzamento|trasporto|rifiuti|igiene urbana/i,
  /documenti di gara|capitolato|indirizzo dei documenti|piattaforma di approvvigionamento/i,
];
// Preserve page references, adjacent lines and diverse topics. Extracts are not full contracts.
export function pageExcerpts(raw:string, previous='') {
  const prior=new Set(previous.split('\n').map(line=>line.replace(/^p\. \d+ · /,'').trim().toLowerCase()));
  const groups:string[][]=Array.from({length:categories.length+1},()=>[]);
  const seen=new Set<string>();
  for (const [page,text] of raw.split('\f').entries()){
    const lines=text.split(/\r?\n/).map(x=>x.replaceAll('\0','').trim().replace(/\s+/gu,' ')).filter(Boolean);
    for(const [index,line] of lines.entries()){
      if(line.length<5)continue;
      const group=categories.findIndex(re=>re.test(line));
      if(group<0&&groups.at(-1)!.length>=10)continue;
      const preceding=lines[index-1]??'';
      const next=lines[index+1]??'';
      const before=/(?:non|senza|esclus[oa]|nessun[ao]?)$/i.test(preceding)?preceding+' ':'';
      const after=next&&(/[:–-]$/.test(line)||/^(?:\d{2}\/\d{2}\/|https?:)/i.test(next))?' '+next:'';
      const full=before+line+after;
      const excerpt=full.length>275?full.slice(0,272)+'…':full;
      const key=excerpt.toLowerCase();
      if(seen.has(key)||prior.has(key)||(previous&&group<0))continue;
      seen.add(key);
      groups[group<0?categories.length:group].push('p. '+(page+1)+' · '+excerpt);
    }
  }
  const output:string[]=[];
  let room=1600;
  for(let i=0;i<20;i++)for(const g of groups){
    const row=g[i];
    if(row&&row.length+1<=room){output.push(row);room-=row.length+1;}
  }
  if(!output.length)throw Error('Nessun passaggio leggibile');
  return output.join('\n');
}
export function attachExcerpt(evidence:string,excerpt:string){
  return evidence.split(marker)[0]+marker+excerpt;
}
export function promptEvidence(evidence:string){
  if(evidence.length<=2200||!evidence.includes(marker))return evidence.slice(0,2200);
  const [base,excerpt]=evidence.split(marker);
  return base.slice(0,540)+'…'+marker+excerpt.slice(0,1600);
}
