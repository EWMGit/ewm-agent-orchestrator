import type { Pool, PoolClient } from 'pg';
import { getConfig } from '../config.js';

type Note = { id: string; scope: string; body: string; lexical: number };
type Embed = (texts: string[]) => Promise<number[][]>;
export function cosine(a: number[], b: number[]) {
  if (!a.length || a.length !== b.length) return 0;
  let dot=0, x=0, y=0;
  for(let i=0;i<a.length;i++){
    dot+=a[i]*b[i]; x+=a[i]*a[i]; y+=b[i]*b[i];
  }
  const score = dot / Math.sqrt(x*y);
  return Number.isFinite(score) ? score : 0;
}
function localEmbed(model: string): Embed {
  return async input => {
    if (!/^[a-z0-9._:/-]+$/i.test(model) || /cloud/i.test(model)) throw Error('Modello non locale');
    const response = await fetch('http://ollama:11434/api/embed', {
      method:'POST', headers:{'Content-Type':'application/json'}, redirect:'error',
      signal:AbortSignal.timeout(8000), body: JSON.stringify({ model,input,truncate:false }),
    });
    if (!response.ok) throw Error('Embedding non disponibile');
    const {embeddings} = await response.json() as {embeddings:number[][]};
    if (!Array.isArray(embeddings) || embeddings.length !== input.length ||
        embeddings.some(v=>!Array.isArray(v)||!v.length||v.length!==embeddings[0].length||!v.every(Number.isFinite)))
      throw Error('Vettori non validi');
    return embeddings;
  };
}
export async function rankNotes(notes: Note[], query: string, embed?: Embed) {
  let vectors: number[][] = [];
  if (embed && notes.length && query.trim()) {
    try { vectors = await embed([query.slice(0,600),...notes.map(n=>n.body)]); }
    catch { /* Preserve scoped lexical recall when the local model is offline. */ }
  }
  const groups = new Map<string, Note[]>();
  const sorted = notes.map((n,i)=>({n,score: Number(n.lexical) +
    (vectors.length ? Math.max(0,cosine(vectors[0],vectors[i+1])) : 0)}))
    .sort((a,b)=>b.score-a.score);
  for(const {n} of sorted) {
    const group = groups.get(n.scope) ?? [];
    if(group.length<2)group.push(n);
    groups.set(n.scope,group);
  }
  return [...groups.values()].flat().map(n=>({scope:n.scope,nota:n.body.slice(0,260),id:n.id}));
}
export async function recall(db: Pool | PoolClient, name: string, role: number, query = '') {
  // Scope first, even before computing local embeddings. No fuzzy client matching.
  const {rows}=await db.query<Note>(
    `WITH q AS (
       SELECT to_tsquery('italian',string_agg(quote_literal(word),' | ')) AS terms
       FROM unnest(tsvector_to_array(to_tsvector('italian',left($3,600)))) AS word
     ), eligible AS (
       SELECT id,scope,body,created,coalesce(ts_rank(to_tsvector('italian',body),terms),0) AS lexical
       FROM sales_memory CROSS JOIN q WHERE retired IS NULL AND
       (scope IN ('azienda','strategia') OR (scope='ruolo' AND role=$2)
         OR (scope='cliente' AND lower(company)=lower(trim($1)) AND company<>''))
     ) SELECT * FROM (SELECT *,row_number() OVER(PARTITION BY scope ORDER BY lexical DESC,created DESC,id) AS pos
       FROM eligible) ranked WHERE pos<=6 ORDER BY pos,scope`,[name,role,query]);
  const model=getConfig().COMMERCIAL_EMBED_MODEL;
  return rankNotes(rows,query,model ? localEmbed(model) : undefined);
}
