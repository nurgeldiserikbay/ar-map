import {randomUUID} from 'node:crypto';
import {IngestionError,parseStrictJson,conflict} from './ingestion.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const vec=(v,n,max)=>Array.isArray(v)&&v.length===n&&Array.from(v).every(x=>Number.isFinite(x)&&Math.abs(x)<=max);
export function validAnchorPose(t,q){return vec(t,3,1000)&&vec(q,4,1)&&Math.abs(Math.hypot(...q)-1)<=1e-6}
async function query(db,sql,args){
 try{return await db.query(sql,args)}catch(e){
 if(e.code==='P0429')fail(429,'QUOTA_EXCEEDED');
 if(e.code==='42501')fail(403,'ACCESS_DENIED');
 if(['40001','23505'].includes(e.code))throw conflict(e.code);
 if(['22023','23514','23502'].includes(e.code))fail(400,'REQUEST');
 fail(503,'UNAVAILABLE')}
}
export async function submitAnchor({db,digest,spaceId,mapId,bytes,idempotencyKey}){
 if(!id(idempotencyKey)||bytes.length>4096)fail(400,'REQUEST');
 const d=parseStrictJson(bytes);
 if(!exact(d,['schema','convention','frameId','mapRevision','generation','t','q'])||d.schema!==2||d.convention!=='RH_Y_UP'||!id(d.frameId)||!id(d.mapRevision)||!Number.isSafeInteger(d.generation)||d.generation<0||!validAnchorPose(d.t,d.q))fail(422,'ANCHOR');
 const r=await query(db,'SELECT * FROM ar_map.create_anchor($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[digest,spaceId,mapId,d.frameId,d.mapRevision,d.generation,d.t,d.q,idempotencyKey,randomUUID()]);
 if(r.rows.length!==1||!id(r.rows[0].anchor_id)||typeof r.rows[0].replayed!=='boolean')fail(503,'INTEGRITY');
 return {anchorId:r.rows[0].anchor_id,replayed:r.rows[0].replayed};
}
export async function getAnchor({db,digest,spaceId,mapId,anchorId}){
 const r=await query(db,'SELECT * FROM ar_map.read_anchors($1,$2,$3,$4,NULL,1)',[digest,spaceId,mapId,anchorId]);
 if(!r.rows.length)fail(404,'NOT_FOUND');
 const a=r.rows[0],generation=String(a.generation),anchorVersion=String(a.anchor_version);
 if(r.rows.length!==1||a.anchor_id!==anchorId||![a.frame_id,a.created_revision,a.head_revision].every(id)||!/^\d{1,19}$/.test(generation)||!/^[1-9][0-9]{0,18}$/.test(anchorVersion)||!validAnchorPose(a.pose_t,a.pose_q))fail(503,'INTEGRITY');
 return {schema:2,convention:'RH_Y_UP',anchorId,spaceId,mapId,frameId:a.frame_id,createdRevision:a.created_revision,mapRevision:a.head_revision,generation,anchorVersion,t:a.pose_t,q:a.pose_q,covariance6:null};
}
