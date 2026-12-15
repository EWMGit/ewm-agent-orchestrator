import test from 'node:test';
import assert from 'node:assert/strict';
import { enrichForRetry, promptFor } from '../orchestrator/commercialCycle.js';
import { assess } from '../orchestrator/review.js';
const item = {id:'1', step:4, company:'A', award:'123-2026', evidence:'Avviso', notes:['RIVEDERE'], sources:[{title:'A',url:'https://ted.europa.eu/it/notice/123-2026/html',description:''}]};
const crm = 'Possibili corrispondenze CRM: 0';
test('la correzione richiede un estratto nuovo e conserva il blocco se manca', async () => {
  const c = {...item};
  const read = async () => 'Documento ufficiale '.repeat(15);
  assert.equal(await enrichForRetry(c,async()=>{throw Error()}),false);
  assert.equal(await enrichForRetry(c,read),true);
  assert.equal(await enrichForRetry(c,read),false);
  assert.equal(await enrichForRetry({...item,award:'ANAC-ABC'},read),false);
  assert.equal(assess(c,crm,null).next.owner,'Laura');
  assert.ok(assess(c,crm,null).issues.length);
});
test('nessun automatismo su rettifiche, ambiguità o codici operatore',()=>{
  for (const result of [assess({...item,evidence:'Rettifica'},crm,null),assess(item,crm+' non univoco',null),assess({...item,company:'TPA-0001'},crm,null)]) {
    assert.equal(result.next.retry,false);
    assert.ok(result.issues.length);
  }
  assert.equal(assess(item,crm+' non univoco',null).next.owner,'Mimmo');
});
test('catalogo riservato alla fase tecnica',()=>{
  for(let step=0;step<5;step++){
    const data=JSON.parse(promptFor({...item,step,context:{modules:['RFID'],knowledge:'catalogo'}},crm)[1].content);
    assert.equal(Boolean(data.incarico.modules),step===2);
    assert.equal(Boolean(data.incarico.knowledge),step===2);
    assert.equal(data.procedura.esito,item.award);
  }
});
import { romeDate } from '../orchestrator/romeDate.js';
test('le gare di oggi richiedono un controllo anche dopo la mezzanotte italiana',()=>{
  const at=new Date('2026-12-14T23:15:00Z');
  assert.equal(romeDate(at),'2026-12-15');
  assert.equal(romeDate(new Date('2026-06-14T22:15:00Z')),'2026-06-15');
  const r=assess({...item,award:undefined,notice:item.award,notes:['RISCONTRO [1]']},crm,'2026-12-15',at);
  assert.match(r.issues.join(' '),/Termine oggi/);
  assert.equal(r.next.retry,false);
});
import { rankNotes, cosine } from '../orchestrator/localMemory.js';
test('memoria locale con recupero lessicale se il modello non risponde',async()=>{
  const notes=['recente','precedente','pertinente'].map((body,i)=>({body,id:String(i),scope:'cliente',lexical:0}));
  const semantic=await rankNotes(notes,'richiesta',async()=>[[1,0],[0,1],[0,1],[1,0]]);
  assert.equal(semantic[0].nota,'pertinente');
  assert.equal(semantic.length,2);
  notes[1].lexical=1;
  const lexical=await rankNotes(notes,'richiesta',async()=>{throw Error()});
  assert.equal(lexical[0].nota,'precedente');
  assert.equal(cosine([0,0],[0,0]),0);
});
test('un requisito escluso non aumenta il punteggio e una rettifica precedente resta visibile',()=>{
  const result=assess({...item,evidence:'Non è richiesto RFID',context:{estrattoPrecedente:'Rettifica del lotto'}},crm,null);
  assert.equal(result.score,20);
  assert.match(result.issues.join(' '),/rettifiche/);
});
