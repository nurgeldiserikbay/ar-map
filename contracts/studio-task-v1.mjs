// Pure task policy; inputs task/principal/head/receipt must come from trusted server state.
import {validateStudioCapture} from './studio-capture-v1.mjs';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=80&&!/[^A-Za-z0-9_-]/.test(v);
const same=(a,b,keys)=>keys.every(k=>a[k]===b[k]);
const scope=['projectId','spaceId','mapId','frameId','baseRevision','generation'];
const contextKeys=['taskId','spaceId','mapId','frameId','baseRevision','generation'];
const fail=code=>Object.freeze({ok:false,code});
export function authorizeStudioSubmission({task,principal,head,manifest,receipt=null}){
 // Authenticated identity must be current even on exact retries.
 if(!principal||principal.active!==true||principal.adultConsent!==true||principal.childMode!==false||!id(principal.actorId)||!id(principal.projectId))return fail('FORBIDDEN');
 if(!task||task.projectId!==principal.projectId||task.assigneeId!==principal.actorId||!['contributor','reviewer','owner'].includes(principal.spaceRole)||principal.spaceId!==task.spaceId)return fail('FORBIDDEN');
 try{validateStudioCapture(manifest)}catch{return fail('INVALID_CAPTURE')}
 if(!same(task,manifest,contextKeys))return fail('TASK_CONTEXT_MISMATCH');
 // Receipt only comes from persisted server state after prior atomic commit.
 if(receipt){
  if(receipt.taskId!==task.taskId||receipt.projectId!==task.projectId||receipt.actorId!==principal.actorId)return fail('FORBIDDEN');
  if(receipt.captureId!==manifest.captureId||receipt.mapSha256!==manifest.mapSha256)return fail('IDEMPOTENCY_CONFLICT');
  if(!id(receipt.candidateId))return fail('INVALID_STATE');
  return Object.freeze({ok:true,action:'replay',candidateId:receipt.candidateId});
 }
 if(task.status!=='assigned')return fail('TASK_NOT_OPEN');
 if(!head||!same(task,head,scope))return fail('STALE_MAP');
 return Object.freeze({ok:true,action:'quarantine'});
}
export function authorizeStudioReview({task,principal}){
 if(!task||!principal||principal.active!==true||principal.adultConsent!==true||principal.childMode!==false||!id(principal.actorId)||!id(principal.projectId)||principal.projectId!==task.projectId||principal.spaceId!==task.spaceId||!['reviewer','owner'].includes(principal.spaceRole)||principal.actorId===task.assigneeId)return fail('FORBIDDEN');
 if(task.status!=='submitted')return fail('TASK_NOT_REVIEWABLE');
 return Object.freeze({ok:true,action:'review-only'});
}
