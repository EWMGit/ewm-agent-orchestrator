import type { PoolClient } from 'pg';
import { assess } from './review.js';

type Snapshot = {
  company:string; notice?:string; award?:string; evidence:string;
  crm:string; deadline:string|null;
  sources:{title:string;url:string;description:string}[];
};
type Infer = (item:Snapshot & {id:string;step:number;notes:string[];context:{termineTED:string|null}}, crm:string)=>Promise<{text:string;model:string}>;
export async function replayStep(db:PoolClient, infer:Infer, report:(text:string)=>void) {
  // At most one step per minute, in the same lock as the ordinary queue.
  const row=(await db.query<{case_id:string;step:number;notes:string[];original:Snapshot}>(
    `SELECT case_id,step,notes,original FROM sales_replay
     WHERE step<5 AND attempts<3 AND due<=now()
     AND NOT EXISTS (SELECT 1 FROM sales_replay WHERE updated>now()-interval '1 minute')
     AND EXISTS (SELECT 1 FROM commercial_discovery WHERE enabled AND id=1)
     ORDER BY step DESC, sample DESC, original->>'deadline' NULLS LAST, case_id
     LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
  if(!row)return false;
  const {case_id:id,original,step}=row;
  const crm=step>=3 ? original.crm || 'CRM non verificato' : 'Non consultato';
  report('Riesame interno · passaggio '+(step+1)+'/5');
  const start=Date.now();
  let output;
  try {
    output=await infer({...original,id,step,notes:row.notes,context:{termineTED:original.deadline}},crm);
  } catch {
    await db.query(`UPDATE sales_replay SET attempts=attempts+1,updated=clock_timestamp(),
      due=clock_timestamp()+interval '10 minutes' WHERE case_id=$1`,[id]);
    return true;
  }
  const notes=[...row.notes,(step===3?crm+'\n':'')+output.text];
  // Hold time constant so a later deadline does not distort the comparison.
  const review=step===4?assess({...original,notes},crm,original.deadline,new Date('2026-12-14T22:41:22Z')):null;
  await db.query(`UPDATE sales_replay SET step=step+1,attempts=0,notes=$2,assessment=$3,
    updated=clock_timestamp(),model=$4,duration_ms=duration_ms+$5 WHERE case_id=$1`,
    [id,JSON.stringify(notes),review,output.model,Math.max(0,Date.now()-start)]);
  return true;
}
