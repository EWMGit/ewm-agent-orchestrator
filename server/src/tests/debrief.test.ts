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
