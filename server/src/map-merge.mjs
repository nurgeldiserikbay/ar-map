import {createHash,randomUUID} from 'node:crypto';
import {parseStrictJson,parseMapDraftJson,IngestionError,conflict} from './ingestion.mjs';
import {validateMapDraft,MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
import {buildMergeCandidate,MAP_MERGE_POLICY_V1} from '../../contracts/map-merge-v1.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const sha=b=>createHash('sha256').update(b).digest('hex');
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const gen=x=>Number.isSafeInteger(x)&&x>=1;
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
async function query(db,sql,args){
 try{return await db.query(sql,args)}catch(e){if(e.code==='42501')fail(403,'ACCESS_DENIED');if(e.code==='P0002')fail(404,'NOT_FOUND');if(['40001','23505'].includes(e.code))throw conflict(e.code);if(e.code==='P0429')fail(429,'QUOTA_EXCEEDED');if(e.code==='22023')fail(400,'REQUEST');fail(503,'UNAVAILABLE')}
}
function readInput(row,space,map,rev,generation){
 if(!row||row.map_id!==map||row.revision_id!==rev||String(row.generation)!==String(generation)||!Buffer.isBuffer(row.body)||row.body.length>MAX_MAP_BYTES||sha(row.body)!==row.digest)fail(503,'INTEGRITY');
 let d;try{d=parseMapDraftJson(row.body)}catch{fail(503,'INTEGRITY')}
 if(!validateMapDraft(d).ok||d.spaceId!==space||d.mapId!==map||d.frameId!==row.frame_id||d.producer!=='device')fail(503,'INTEGRITY');
 return d;
}
export async function submitMerge({db,digest,spaceId,mapId,idempotencyKey,bytes}){
 if(!id(spaceId)||!id(mapId)||!id(idempotencyKey)||!(bytes instanceof Uint8Array)||bytes.length>65536)fail(400,'REQUEST');
 const req=parseStrictJson(bytes);
 if(!exact(req,['sourceMapId','targetRevision','targetGeneration','sourceRevision','sourceGeneration','transform','matches'])||![req.sourceMapId,req.targetRevision,req.sourceRevision].every(id)||req.sourceMapId===mapId||!gen(req.targetGeneration)||!gen(req.sourceGeneration)||!exact(req.transform,['parentFrameId','childFrameId','t','q'])||!Array.isArray(req.matches)||req.matches.length>256||!req.matches.every(x=>exact(x,['targetId','sourceId','kind'])))fail(400,'REQUEST');
 // Reject impossible geometry before fetching two potentially large private map bodies.
 const policy=MAP_MERGE_POLICY_V1,pose=req.transform;
 const vec=(x,n,m)=>Array.isArray(x)&&x.length===n&&x.every(v=>Number.isFinite(v)&&Math.abs(v)<=m);
 if(!id(pose.parentFrameId)||!id(pose.childFrameId)||pose.parentFrameId===pose.childFrameId||!vec(pose.t,3,2000)||!vec(pose.q,4,1)||Math.abs(Math.hypot(...pose.q)-1)>1e-6)fail(422,'TRANSFORM');
 if(req.matches.length<policy.minFit+policy.minHoldout)fail(422,'MATCH_COUNT');
 const targetIds=new Set(),sourceIds=new Set();let fit=0,holdout=0;
 for(const m of req.matches){
  if(!id(m.targetId)||!id(m.sourceId)||!['fit','holdout'].includes(m.kind)||targetIds.has(m.targetId)||sourceIds.has(m.sourceId))fail(422,'MATCH_DUPLICATE');
  targetIds.add(m.targetId);sourceIds.add(m.sourceId);if(m.kind==='fit')fit++;else holdout++;
 }
 if(fit<policy.minFit||holdout<policy.minHoldout)fail(422,'MATCH_COUNT');
 const args=[digest,spaceId,mapId,req.sourceMapId,req.targetRevision,req.targetGeneration,req.sourceRevision,req.sourceGeneration];
 const r=await query(db,'SELECT * FROM ar_map.merge_inputs($1,$2,$3,$4,$5,$6,$7,$8)',args);
 if(r.rows.length!==2)fail(503,'INTEGRITY');
 const tr=r.rows.find(x=>x.map_id===mapId),sr=r.rows.find(x=>x.map_id===req.sourceMapId);
 const target=readInput(tr,spaceId,mapId,req.targetRevision,req.targetGeneration),source=readInput(sr,spaceId,req.sourceMapId,req.sourceRevision,req.sourceGeneration);
 const requestDigest=sha(bytes);
 const merged=buildMergeCandidate({target,source,targetRevision:req.targetRevision,sourceRevision:req.sourceRevision,transform:req.transform,matches:req.matches,namespace:'merge_'+sha(Buffer.from(idempotencyKey+':'+requestDigest)).slice(0,40)});
 if(!merged.ok)fail(422,merged.code);
 if(merged.draft.producer!=='device')fail(422,'SYNTHETIC');
 const result=await query(db,'SELECT * FROM ar_map.stage_merge($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',[...args,tr.digest,sr.digest,requestDigest,idempotencyKey,randomUUID(),Buffer.from(JSON.stringify(merged.draft)),JSON.stringify({policy:'map-merge-v1',transform:req.transform,matches:req.matches,report:merged.report})]);
 const receipt=result.rows[0];if(result.rows.length!==1||!id(receipt.candidate_id)||typeof receipt.replayed!=='boolean')fail(503,'INTEGRITY');
 return {candidateId:receipt.candidate_id,replayed:receipt.replayed,state:'quarantined-at-submission',report:merged.report};
}
export async function getMergeEvidence({db,digest,spaceId,mapId,candidateId}){
 if(![spaceId,mapId,candidateId].every(id))fail(400,'REQUEST');
 const r=await query(db,'SELECT ar_map.merge_evidence($1,$2,$3,$4) AS evidence',[digest,spaceId,mapId,candidateId]);
 const d=r.rows[0]?.evidence;if(r.rows.length!==1||!d||typeof d!=='object')fail(503,'INTEGRITY');return d;
}
