import {createHash,randomUUID} from 'node:crypto';
import {validateMapDraft,MAX_MAP_BYTES,MAX_LANDMARKS} from '../../contracts/map-v1.mjs';
export class IngestionError extends Error {
 constructor(status,code,reason){super(code);this.status=status;this.code=code;if(reason!==undefined)this.reason=reason;}
}
// 409 reason (sdk-server-v1): 40001 = state moved since the client read it, 23505 = same
// Idempotency-Key with a different request. Other SQLSTATEs carry no reason.
export const CONFLICT_REASONS=Object.freeze({'40001':'STALE_VERSION','23505':'IDEMPOTENCY_CONFLICT'});
export const conflict=sqlstate=>new IngestionError(409,'CONFLICT',CONFLICT_REASONS[sqlstate]);
const bad=(status,code)=>{throw new IngestionError(status,code)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
// Bounded recursive JSON grammar; rejects duplicate decoded keys at every depth.
// JSON.parse alone silently accepts duplicates. No unbounded nesting or token count.
export function parseStrictJson(bytes,{mapDraft=false}={}){
 if(!(bytes instanceof Uint8Array)||bytes.length===0||bytes.length>MAX_MAP_BYTES)bad(413,'BODY_SIZE');
 let s;try{s=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}catch{bad(400,'UTF8')}
 let i=0,tokens=0;
 // charCode test: a per-character RegExp made 10 MiB of whitespace block the event loop ~300 ms.
 const ws=()=>{for(let c=s.charCodeAt(i);c===32||c===9||c===10||c===13;c=s.charCodeAt(++i));};
 const err=()=>bad(400,'JSON');
 function str(){
  if(s[i++]!=='"')err();const start=i-1;
  while(i<s.length){const c=s[i++];if(c==='"'){try{return JSON.parse(s.slice(start,i))}catch{err()}}
   if(c==='\\'){if(i>=s.length)err();i++}else if(c.charCodeAt(0)<32)err()}
  err();
 }
 function value(depth){
  if(depth>16||++tokens>200000)bad(400,'JSON_LIMIT');ws();const c=s[i];
  if(c==='{'){
   // v1 root has nine fields; each landmark has four. Reject excess before decoding the next key.
   if(mapDraft&&depth!==0&&depth!==2)bad(422,'SHAPE');
   const maxKeys=depth===0?9:4;
   i++;ws();const keys=new Set();if(s[i]==='}'){i++;return}
   for(;;){ws();if(mapDraft&&keys.size>=maxKeys)bad(422,depth===0?'SHAPE':'LANDMARK');const k=str();if(keys.has(k))bad(400,'DUPLICATE_KEY');keys.add(k);
    ws();if(s[i++]!==':')err();value(depth+1);ws();const end=s[i++];if(end==='}')return;if(end!==',')err()}}
  if(c==='['){
   if(mapDraft&&depth!==1&&depth!==3)bad(422,'SHAPE');
   const maxItems=depth===3?3:MAX_LANDMARKS;let items=0;
   i++;ws();if(s[i]===']'){i++;return}for(;;){if(mapDraft&&++items>maxItems)bad(422,depth===3?'POSITION':'LIMIT');value(depth+1);ws();const end=s[i++];if(end===']')return;if(end!==',')err()}}

  if(c==='"'){str();return}
  const re=/(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;re.lastIndex=i;
  const m=re.exec(s);if(!m)err();i=re.lastIndex;
 }
 value(0);ws();if(i!==s.length)err();
 try{return JSON.parse(s)}catch{err()}
}
// Map-specific preparse budgets follow the v1 wire shape, not an arbitrary smaller byte limit.
// Semantic validation and exact-byte digest remain mandatory after parsing.
export const parseMapDraftJson=bytes=>parseStrictJson(bytes,{mapDraft:true});
// Adapter boundary: db.query must use parameterized SQL and trusted connection.
// Authenticate within SQL transaction; no client-supplied actor or role.
export async function submitMap({db,authorization,spaceId,mapId,idempotencyKey,generation,bytes}){
 const token=typeof authorization==='string'&&/^Bearer [A-Za-z0-9_-]{43,128}$/.test(authorization)?authorization.slice(7):null;
 if(!token)bad(401,'AUTH_REQUIRED');
 if(!id(spaceId)||!id(mapId)||!id(idempotencyKey)||!Number.isSafeInteger(generation)||generation<0)bad(400,'REQUEST');
 // Avoid a second 10 MiB copy when the HTTP layer already supplies a Buffer.
 const body=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes instanceof Uint8Array?bytes:[]);
 const draft=parseMapDraftJson(body);
 const validated=validateMapDraft(draft);if(!validated.ok)bad(422,validated.code);
 if(draft.spaceId!==spaceId||draft.mapId!==mapId)bad(400,'SCOPE');
 const digest=createHash('sha256').update(token).digest('hex');
 try{
  const result=await db.query('SELECT * FROM ar_map.ingest_candidate($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [digest,spaceId,mapId,draft.frameId,draft.baseRevision,generation,draft.producer,idempotencyKey,randomUUID(),body]);
  if(result.rows.length!==1)bad(500,'INTERNAL');
  return {candidateId:result.rows[0].candidate_id,replayed:result.rows[0].replayed,state:'quarantined-at-submission'};
 }catch(e){
  if(e instanceof IngestionError)throw e;
  if(e.code==='P0429')bad(429,'QUOTA_EXCEEDED');
  if(e.code==='42501')bad(403,'ACCESS_DENIED');
  if(e.code==='40001'||e.code==='23505')throw conflict(e.code);
  if(e.code==='22023')bad(400,'REQUEST');
  bad(503,'UNAVAILABLE');
 }
}
