import {test} from 'node:test';
import assert from 'node:assert/strict';
import {transcript,voiceInput} from '../orchestrator/voice.js';
const data=Buffer.from('esempio di prova').toString('base64');
test('voce con destinazione fissa e sola anteprima',async()=>{
  assert.equal(voiceInput.safeParse({action:'transcribe',data,url:'altro'}).success,false);
  assert.equal(voiceInput.safeParse({action:'transcribe',data:'X'.repeat(1800001)}).success,false);
  assert.equal(await transcript(data,async (url,options)=>{
    assert.equal(url,'http://voice:8080/voice');
    assert.equal(options?.redirect,'error');
    assert.equal(options?.body?.toString(),'esempio di prova');
    return Response.json({text:'  Chiamare Giovanni  '});
  }),'Chiamare Giovanni');
});
test('rilascio del servizio dopo errori e rifiuto di audio simultanei',async()=>{
  await assert.rejects(transcript(data,async()=>new Response(null,{status:413})));
  await assert.rejects(transcript(data,async()=>Response.json({text:''})));
  await transcript(data,async()=>{
    await assert.rejects(transcript(data,async()=>{throw Error('non raggiungibile')}),/occupata/);
    return Response.json({text:'ok'});
  });
});
import {canRunVoice} from '../orchestrator/capacity.js';
test('la capacità audio va misurata con il modello già in memoria',()=>{
  const ready={ramMiB:5120,diskMiB:12288,logical:4,loaded:true};
  assert.ok(canRunVoice(ready));
  for (const limit of [{ramMiB:5119},{diskMiB:12287},{logical:3},{loaded:false}])
    assert.equal(canRunVoice({...ready,...limit}),false);
});
