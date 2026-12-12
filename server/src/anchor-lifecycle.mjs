import {IngestionError,parseStrictJson,conflict} from './ingestion.mjs';
import {validAnchorPose} from './anchors.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const safe=x=>Number.isSafeInteger(x)&&x>=0;
const version=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
async function query(db,sql,args){try{return await db.query(sql,args)}catch(e){if(e.code==='P0429')fail(429,'QUOTA_EXCEEDED');if(e.code==='42501')fail(403,'ACCESS_DENIED');if(e.code==='P0002')fail(404,'NOT_FOUND');if(e.code==='40001')throw conflict(e.code);if(['22023','23514','23502','22003'].includes(e.code))fail(400,'REQUEST');fail(503,'UNAVAILABLE')}}
export function anchorRecord(a,spaceId,mapId){
 const generation=String(a.generation),anchorVersion=String(a.anchor_version);
 if(![a.anchor_id,a.frame_id,a.created_revision,a.head_revision].every(id)||!/^\d{1,19}$/.test(generation)||!version(anchorVersion)||!validAnchorPose(a.pose_t,a.pose_q))fail(503,'INTEGRITY');
 return {schema:2,convention:'RH_Y_UP',anchorId:a.anchor_id,spaceId,mapId,frameId:a.frame_id,createdRevision:a.created_revision,mapRevision:a.head_revision,generation,anchorVersion,t:a.pose_t,q:a.pose_q,covariance6:null};
}
export async function listAnchors({db,digest,spaceId,mapId,cursor=null,limit=50}){
 if(cursor!==null&&!id(cursor)||!Number.isInteger(limit)||limit<1||limit>100)fail(400,'REQUEST');
 const r=await query(db,'SELECT * FROM ar_map.read_anchors($1,$2,$3,NULL,$4,$5)',[digest,spaceId,mapId,cursor,limit+1]);
 if(r.rows.length>limit+1)fail(503,'INTEGRITY');
 const anchors=r.rows.slice(0,limit).map(a=>anchorRecord(a,spaceId,mapId));
 return {anchors,cursor:r.rows.length>limit?anchors.at(-1).anchorId:null};
}
export async function mutateAnchor({db,digest,spaceId,mapId,anchorId,bytes,deleted}){
 const d=parseStrictJson(bytes);
 const keys=['mapRevision','generation','anchorVersion',...deleted?[]:['t','q']];
 if(!exact(d,keys)||!id(d.mapRevision)||!safe(d.generation)||!version(d.anchorVersion)||(!deleted&&!validAnchorPose(d.t,d.q)))fail(400,'REQUEST');
 const r=await query(db,'SELECT ar_map.mutate_anchor($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS version',[digest,spaceId,mapId,anchorId,d.mapRevision,d.generation,d.anchorVersion,deleted,deleted?null:d.t,deleted?null:d.q]);
 const v=String(r.rows[0]?.version);
 if(r.rows.length!==1||!version(v))fail(503,'INTEGRITY');
 return {anchorId,anchorVersion:v,deleted};
}
