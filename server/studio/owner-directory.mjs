import {IngestionError} from '../src/ingestion.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
const nullableId=x=>x===null||id(x);
const gen=x=>Number.isSafeInteger(x)&&x>=0;
const roles=new Set(['contributor','reviewer','owner']);
const states=new Set(['assigned','cancelled','stale','quarantined','accepted','rejected','published']);
export async function studioOwnerDirectory({db,digest,spaceId,mapId,after=null}){
 if(![spaceId,mapId].every(id)||!nullableId(after)||typeof digest!=='string'||!/^[0-9a-f]{64}$/.test(digest))fail(400,'REQUEST');
 let r;try{r=await db.query('SELECT ar_map.studio_owner_directory($1,$2,$3,$4) AS directory',[digest,spaceId,mapId,after])}
 catch(e){if(e.code==='42501')fail(403,'ACCESS_DENIED');if(e.code==='22023')fail(400,'REQUEST');fail(503,'UNAVAILABLE')}
 const d=r.rows[0]?.directory;
 if(r.rows.length!==1||!d||!id(d.frameId)||!nullableId(d.baseRevision)||!gen(d.generation)||!nullableId(d.next)||!Array.isArray(d.staff)||d.staff.length>100||!Array.isArray(d.tasks)||d.tasks.length>256)fail(503,'INTEGRITY');
 let previous=after;const staff=d.staff.map(x=>{
  if(!x||!id(x.actorId)||!roles.has(x.role)||(previous!==null&&x.actorId<=previous))fail(503,'INTEGRITY');
  previous=x.actorId;return {actorId:x.actorId,role:x.role};
 });
 if(d.next!==null&&(staff.length!==100||d.next!==previous))fail(503,'INTEGRITY');
 const seen=new Set(),tasks=d.tasks.map(t=>{
  if(!t||!id(t.taskId)||seen.has(t.taskId)||!id(t.assigneeId)||!id(t.frameId)||!nullableId(t.baseRevision)||!gen(t.generation)||!states.has(t.status)||(['quarantined','accepted','rejected','published'].includes(t.status)?!id(t.candidateId):t.candidateId!==null))fail(503,'INTEGRITY');
  seen.add(t.taskId);return {taskId:t.taskId,assigneeId:t.assigneeId,frameId:t.frameId,baseRevision:t.baseRevision,generation:t.generation,status:t.status,candidateId:t.candidateId};
 });
 return {spaceId,mapId,frameId:d.frameId,baseRevision:d.baseRevision,generation:d.generation,staff,next:d.next,tasks};
}
