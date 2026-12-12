import {verifyControlLogin} from '../src/project-onboarding.mjs';
const ceilings=Object.freeze({project_spaces:100n,project_candidate_bytes:4294967296n,project_anchor_count:100000n});
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const number=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const kind=x=>typeof x==='string'&&Object.hasOwn(ceilings,x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const invalid=()=>{throw Error('INVALID_CONTROL_REQUEST')};
export async function setProjectQuota(db,body){
 if(!exact(body,['projectId','kind','expected','newLimit','confirm'])||!id(body.projectId)||!kind(body.kind)||!number(body.expected)||!number(body.newLimit)||BigInt(body.newLimit)>ceilings[body.kind]||body.confirm!==body.projectId+'/'+body.kind)invalid();
 await verifyControlLogin(db);
 let r;try{r=await db.query('SELECT * FROM ar_map.console_set_project_quota($1,$2,$3,$4)',[body.projectId,body.kind,body.expected,body.newLimit])}
 catch(e){throw Error(e?.code==='40001'?'CONTROL_CONFLICT':e?.code==='42501'?'CONTROL_DENIED':e?.code==='22023'?'INVALID_CONTROL_REQUEST':'CONTROL_FAILED')}
 const a=r.rows?.[0];if(r.rows?.length!==1||a.kind!==body.kind||!number(a.used)||a.max_units!==body.newLimit||typeof a.changed!=='boolean')throw Error('CONTROL_FAILED');
 return {kind:a.kind,used:a.used,limit:a.max_units,changed:a.changed};
}
export async function readQuotaHistory(db,body){
 if(!exact(body,['action','projectId','before','limit'])||body.action!=='quota-history'||!id(body.projectId)||body.before!==null&&(!number(body.before)||body.before==='0')||!Number.isInteger(body.limit)||body.limit<1||body.limit>50)invalid();
 await verifyControlLogin(db);
 let r;try{r=await db.query('SELECT * FROM ar_map.console_quota_history($1,$2,$3)',[body.projectId,body.before,body.limit+1])}catch{throw Error('OVERVIEW_UNAVAILABLE')}
 if(!Array.isArray(r.rows)||r.rows.length>body.limit+1)throw Error('OVERVIEW_UNAVAILABLE');
 const items=r.rows.slice(0,body.limit).map(a=>{
  if(!number(a.event_id)||a.event_id==='0'||!kind(a.kind)||![a.old_limit,a.new_limit,a.used_at_change].every(number)||!(a.occurred_at instanceof Date)||!Number.isFinite(a.occurred_at.getTime()))throw Error('OVERVIEW_UNAVAILABLE');
  return {eventId:a.event_id,kind:a.kind,oldLimit:a.old_limit,newLimit:a.new_limit,usedAtChange:a.used_at_change,occurredAt:a.occurred_at.toISOString()};
 });
 return {items,next:r.rows.length>body.limit?items.at(-1).eventId:null};
}
