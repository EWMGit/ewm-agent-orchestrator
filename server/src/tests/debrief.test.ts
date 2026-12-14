import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedExtracts,debriefInput} from '../orchestrator/debrief.js';
test('resoconto vincolato alla fonte senza importi inventati o duplicati',()=>{
  const text='Giovanni chiede il 10%. Non ho confermato.\nInvio il preventivo venerdì.';
  const result=verifiedExtracts(text,JSON.stringify({esito:['Non ho confermato.'],
    richieste:['Giovanni chiede il 10%.'],impegni:['ho confermato.','Concesso il 15%.','Invio il preventivo venerdì.'],daChiarire:['Non ho confermato.']}));
  assert.deepEqual(result.impegni,['Invio il preventivo venerdì.']);
  assert.deepEqual(result.daChiarire,[]);
  assert.equal(debriefInput.safeParse({action:'debrief',text,send:true}).success,false);
  assert.throws(()=>verifiedExtracts(text,'{"esito":["Concesso il 15%."],"richieste":[],"impegni":[],"daChiarire":[]}'));
});
import {examples,scoreSample} from '../orchestrator/modelTest.js';
test('il confronto penalizza lo sconto registrato come impegno e le omissioni',()=>{
  const [a,b,c]=examples[0];
  assert.deepEqual(scoreSample(examples[0],{richieste:[],esito:[b[1]],impegni:[a[1],c[1]],daChiarire:[]}),
    {points:2,total:3,extra:1});
  assert.deepEqual(scoreSample(examples[0],{richieste:[a[1]],esito:[b[1]],impegni:[],daChiarire:[]}),
    {points:2,total:3,extra:0});
  assert.equal(examples.flat().length,15);
});
