import {IngestionError,parseStrictJson,conflict} from '../src/ingestion.mjs';
import {revisionHistory} from './ui/history-model.mjs';
const fail=(status,code)=>{throw new IngestionError(status,code)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const generation=x=>Number.isSafeInteger(x)&&x>=0;
const shape=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const states=new Set(['assigned','cancelled','stale','quarantined','accepted','rejected','published']);
export async function studioTaskApi({db,digest,spaceId,mapId,action,taskId,bytes,after=null}){
 if(!id(spaceId)||!id(mapId)||typeof digest!=='string'||!/^[0-9a-f]{64}$/.test(digest))fail(400,'REQUEST');
 let sql,args;
 if(action==='history'){
  if(taskId!==undefined||bytes!==undefined||after!==null)fail(400,'REQUEST');
  try{
   const {rows}=await db.query('SELECT ar_map.studio_revision_history($1,$2,$3) AS history',[digest,spaceId,mapId]);
   if(!Array.isArray(rows)||rows.length!==1)fail(503,'INTEGRITY');
   try{return revisionHistory(rows[0].history)}catch{fail(503,'INTEGRITY')}
  }catch(e){if(e instanceof IngestionError)throw e;if(e.code==='42501')fail(403,'ACCESS_DENIED');fail(503,'UNAVAILABLE')}
 }
 if(action==='workers'){
  if(taskId!==undefined||bytes!==undefined||(after!==null&&!id(after)))fail(400,'REQUEST');
  try{
   const {rows}=await db.query('SELECT * FROM ar_map.studio_list_workers($1,$2,$3,$4,$5)',[digest,spaceId,mapId,after,100]);
   if(!Array.isArray(rows)||rows.length>101)fail(503,'INTEGRITY');
   let previous=after;
   for(const r of rows){if(!id(r.actor_id)||!['contributor','reviewer','owner'].includes(r.role)||(previous!==null&&r.actor_id<=previous))fail(503,'INTEGRITY');previous=r.actor_id}
   const items=rows.slice(0,100).map(r=>({actorId:r.actor_id,role:r.role}));
   return {workers:items,next:rows.length===101?items.at(-1).actorId:null};
  }catch(e){if(e instanceof IngestionError)throw e;if(e.code==='42501')fail(403,'ACCESS_DENIED');if(e.code==='22023')fail(400,'REQUEST');fail(503,'UNAVAILABLE')}
 }
 if(after!==null)fail(400,'REQUEST');
 if(action==='assign'){
  if(taskId!==undefined||!Buffer.isBuffer(bytes)||bytes.length>4096)fail(400,'REQUEST');
  const d=parseStrictJson(bytes);
  if(!shape(d,['taskId','assigneeId','frameId','baseRevision','generation'])||![d.taskId,d.assigneeId,d.frameId].every(id)||!(d.baseRevision===null||id(d.baseRevision))||!generation(d.generation))fail(400,'REQUEST');
  taskId=d.taskId;
  sql='SELECT ar_map.studio_assign($1,$2,$3,$4,$5,$6,$7,$8) AS task_id';
  args=[digest,spaceId,mapId,taskId,d.assigneeId,d.frameId,d.baseRevision,d.generation];
 }else if(action==='cancel'){
  if(!id(taskId)||bytes!==undefined)fail(400,'REQUEST');
  sql='SELECT ar_map.studio_cancel($1,$2,$3,$4) AS cancelled';args=[digest,spaceId,mapId,taskId];
 }else if(action==='mine'||action==='review'||action==='owner'){
  if(taskId!==undefined||bytes!==undefined)fail(400,'REQUEST');
  sql='SELECT * FROM ar_map.studio_list_tasks($1,$2,$3,$4)';args=[digest,spaceId,mapId,action];
 }else fail(404,'NOT_FOUND');
 try{
  const {rows}=await db.query(sql,args);
  if(!Array.isArray(rows))fail(503,'INTEGRITY');
  if(action==='assign'){
   if(rows.length!==1||rows[0].task_id!==taskId)fail(503,'INTEGRITY');
   return {taskId,status:'assigned'};
  }
  if(action==='cancel'){
   if(rows.length!==1||typeof rows[0].cancelled!=='boolean')fail(503,'INTEGRITY');
   return {taskId,status:'cancelled',changed:rows[0].cancelled};
  }
  if(rows.length>256)fail(503,'INTEGRITY');
  const seen=new Set();
  const tasks=rows.map(r=>{
   const gen=typeof r.generation==='string'&&/^\d{1,16}$/.test(r.generation)?Number(r.generation):r.generation;
   const submitted=['quarantined','accepted','rejected','published'].includes(r.status);
   if(!id(r.task_id)||seen.has(r.task_id)||!id(r.frame_id)||!(r.base_revision===null||id(r.base_revision))||!generation(gen)||!states.has(r.status)||(submitted?!id(r.candidate_id):r.candidate_id!==null)||(action==='review'&&r.status!=='quarantined')||(action==='owner'&&!id(r.assignee_id)))fail(503,'INTEGRITY');
   seen.add(r.task_id);
   return {taskId:r.task_id,spaceId,mapId,frameId:r.frame_id,baseRevision:r.base_revision,generation:gen,status:r.status,candidateId:r.candidate_id,...(action==='owner'?{assigneeId:r.assignee_id}:{})};
  });
  return {tasks};
 }catch(e){
  if(e instanceof IngestionError)throw e;
  if(e.code==='42501')fail(403,'ACCESS_DENIED');
  if(e.code==='40001'||e.code==='23505')throw conflict(e.code);
  if(e.code==='22023')fail(400,'REQUEST');
  if(e.code==='P0429')fail(429,'QUOTA_EXCEEDED');
  fail(503,'UNAVAILABLE');
 }
}
