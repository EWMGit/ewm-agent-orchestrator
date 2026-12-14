import type { PoolClient } from 'pg';
import {getConfig} from '../config.js';
import {debrief} from './debrief.js';
import {inspectCapacity} from './capacity.js';

const suite='it-meeting-v1';
const candidate='qwen3:4b-instruct-2507-q4_K_M';
type Label='esito'|'richieste'|'impegni'|'daChiarire';
type Sample=[Label,string][];
export const examples:Sample[]=[
  [['richieste','Il cliente chiede uno sconto del 10%.'],['esito','Non ho autorizzato lo sconto.'],['impegni','Invio il preventivo venerdì.']],
  [['esito','La trattativa è sospesa fino a marzo.'],['daChiarire','Resta da chiarire chi gestisce le bilance.'],['richieste','Il cliente chiede la scheda tecnica.']],
  [['esito','Il sopralluogo è stato annullato.'],['impegni','Marco richiama il Comune lunedì.'],['daChiarire','Non sappiamo ancora se il budget sia disponibile.']],
  [['richieste','Il direttore desidera una dimostrazione.'],['impegni','Laura prepara la presentazione entro martedì.'],['impegni','Io verifico la disponibilità della sala.']],
  [['esito','Nessun ordine è stato firmato.'],['daChiarire','Quale sede deve ricevere i lettori?'],['richieste','Giovanni chiede una quotazione per due sedi.']],
];
const clean=(s:string)=>s.trim().replace(/[.!?]$/u,'');
export function scoreSample(expected:Sample, actual:Record<Label,string[]>){
  const points=expected.filter(([field,line])=>actual[field].some(x=>clean(x)===clean(line))).length;
  return {points,total:expected.length,extra:Object.values(actual).flat().length-points};
}
let stage='waiting';
let pulling=false;
let attempts=0;
let retryAt=0;
let nextRun=0;
export const modelTestStatus=()=>stage;
async function install(){
  pulling=true;
  stage='downloading';
  attempts++;
  try {
    const response=await fetch('http://ollama:11434/api/pull',{
      method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
      body:JSON.stringify({model:candidate,stream:false}),signal:AbortSignal.timeout(1200000),
    });
    if(!response.ok || (await response.json() as {status:string}).status!=='success')throw Error();
    stage='ready';
  }catch{
    stage='download_unavailable';
    retryAt=Date.now()+300000;
  }finally{pulling=false;}
}
export async function modelStep(db:PoolClient,report:(s:string)=>void){
  if(Date.now()<nextRun || stage==='done')return false;
  nextRun=Date.now()+30000;
  const config=getConfig();
  if(config.OLLAMA_BASE_URL!=='http://ollama:11434'||config.SEED_DEFAULT_MISSION)return false;
  const primary=config.COMMERCIAL_REVIEW_MODEL || config.DEFAULT_MODEL;
  if(primary.toLowerCase()===candidate.toLowerCase()){stage='same_model';return false;}
  const existing=await db.query('SELECT model,sample FROM sales_model_tests WHERE suite=$1',[suite]);
  const pending=(model:string)=>examples.findIndex((_,i)=>!existing.rows.some(r=>r.model===model&&r.sample===i));
  const baseline=pending(primary), alternative=pending(candidate);
  if(baseline<0&&alternative<0){stage='done';return false;}
  const capacity=await inspectCapacity();
  const installed=capacity.installed.some(x=>x.name.toLowerCase()===candidate.toLowerCase());
  if(!installed&&!pulling&&attempts<2&&Date.now()>=retryAt){
    if(capacity.loaded&&capacity.diskMiB>=12288&&capacity.ramMiB>=3072)void install();
    else stage='capacity_wait';
  }
  if(baseline<0&&!installed)return false;
  const model=baseline>=0?primary:candidate;
  const sample=baseline>=0?baseline:alternative;
  if(model===candidate&&capacity.ramMiB<2048&&!capacity.running.some(x=>x.name===candidate)){
    stage='capacity_wait';return false;
  }
  if(!pulling)stage=baseline>=0?'baseline':'candidate';
  report('Prova locale · incontro simulato '+(sample+1)+'/'+examples.length);
  const expected=examples[sample];
  const start=Date.now();
  let score={points:0,total:expected.length,extra:0},failed=false;
  try {
    score=scoreSample(expected,await debrief(expected.map(x=>x[1]).join(' '),model));
  }catch{failed=true;}
  await db.query(`INSERT INTO sales_model_tests(suite,model,sample,points,total,extra,elapsed_ms,failed)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
    [suite,model,sample,score.points,score.total,score.extra,Date.now()-start,failed]);
  return true;
}
export async function syntheticResults(db:Pick<PoolClient,'query'>){
  const cfg=getConfig();
  const models=[cfg.COMMERCIAL_REVIEW_MODEL||cfg.DEFAULT_MODEL,candidate];
  return (await db.query(`SELECT CASE WHEN model=$2 THEN 'baseline' ELSE 'candidate' END AS variant,
    count(*)::int AS tested,sum(points)::int AS correct,sum(total)::int AS total,
    sum(extra)::int AS misplaced,count(*) FILTER (WHERE failed)::int AS failures,
    round((percentile_cont(0.5) WITHIN GROUP (ORDER BY elapsed_ms) FILTER (WHERE NOT failed))::numeric/1000,1)::float AS median_seconds
    FROM sales_model_tests WHERE suite=$1 AND model IN ($2,$3) GROUP BY model ORDER BY variant`,
    [suite,...models])).rows;
}
