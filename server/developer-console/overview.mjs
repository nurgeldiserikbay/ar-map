import {readAdmissionHistory} from './admission-history.mjs';
import {readQuotaHistory} from './quota-control.mjs';
import {readUsage} from './usage.mjs';
import {verifyControlLogin} from '../src/project-onboarding.mjs';
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const count=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const cursor=x=>count(x)&&x!=='0';
const actions=['project_create','actor_create','actor_policy','actor_revoke','project_revoke'];
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const invalid=()=>{throw Error('INVALID_CONTROL_REQUEST')};
export async function readOverview(db,body){
 if(body?.action==='admission-history')return readAdmissionHistory(db,body);
 if(body?.action==='quota-history')return readQuotaHistory(db,body);
 if(body?.action==='usage')return readUsage(db,body);
 const limit=body?.limit;
 if(!Number.isInteger(limit)||limit<1||limit>50)invalid();
 let sql,params;
 if(body.action==='projects'){
  if(!exact(body,['action','after','limit'])||body.after!==null&&!id(body.after))invalid();
  sql='SELECT * FROM ar_map.console_projects($1,$2)';params=[body.after,limit+1];
 }else if(body.action==='activity'){
  if(!exact(body,['action','projectId','before','limit'])||!id(body.projectId)||body.before!==null&&!cursor(body.before))invalid();
  sql='SELECT * FROM ar_map.console_project_activity($1,$2,$3)';params=[body.projectId,body.before,limit+1];
 }else invalid();
 await verifyControlLogin(db);
 let result;try{result=await db.query(sql,params)}catch{throw Error('OVERVIEW_UNAVAILABLE')}
 if(!Array.isArray(result.rows)||result.rows.length>limit+1)throw Error('OVERVIEW_UNAVAILABLE');
 const rows=result.rows.slice(0,limit).map(r=>{
  if(body.action==='projects'){
   if(!id(r.project_id)||typeof r.revoked!=='boolean'||![r.spaces,r.lifetime_slots,r.slot_limit].every(count))throw Error('OVERVIEW_UNAVAILABLE');
   return {projectId:r.project_id,revoked:r.revoked,activeSpaces:r.spaces,lifetimeSlots:r.lifetime_slots,slotLimit:r.slot_limit};
  }
  if(!cursor(r.event_id)||!actions.includes(r.action)||!(r.occurred_at instanceof Date)||!Number.isFinite(r.occurred_at.getTime()))throw Error('OVERVIEW_UNAVAILABLE');
  return {eventId:r.event_id,action:r.action,occurredAt:r.occurred_at.toISOString()};
 });
 return {items:rows,next:result.rows.length>limit?(body.action==='projects'?rows.at(-1).projectId:rows.at(-1).eventId):null};
}
