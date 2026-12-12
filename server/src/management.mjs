import {randomUUID} from 'node:crypto';
import {IngestionError,parseStrictJson,conflict} from './ingestion.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const shape=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export async function manageMap({db,digest,spaceId,mapId,action,bytes}){
 if(!id(spaceId)||!id(mapId)||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))fail(400,'REQUEST');
 if(bytes.length>4096)fail(413,'BODY_SIZE');
 const d=parseStrictJson(bytes);
 let sql,args,revision;
 if(action==='review'){
  if(!shape(d,['candidateId','accept'])||!id(d.candidateId)||typeof d.accept!=='boolean')fail(400,'REQUEST');
  sql='SELECT ar_map.manage_review($1,$2,$3,$4,$5)';
  args=[digest,spaceId,mapId,d.candidateId,d.accept];
 }else if(action==='publish'||action==='rollback'){
  const target=action==='publish'?'candidateId':'targetRevision';
  if(!shape(d,[target,'expectedRevision','expectedGeneration'])||!id(d[target])||!(d.expectedRevision===null||id(d.expectedRevision))||!Number.isSafeInteger(d.expectedGeneration)||d.expectedGeneration<0)fail(400,'REQUEST');
  if(action==='publish'){
   revision=randomUUID();sql='SELECT ar_map.manage_publish($1,$2,$3,$4,$5,$6,$7) AS generation';
   args=[digest,spaceId,mapId,d.candidateId,d.expectedRevision,d.expectedGeneration,revision];
  }else{
   revision=d.targetRevision;sql='SELECT ar_map.manage_rollback($1,$2,$3,$4,$5,$6) AS generation';
   args=[digest,spaceId,mapId,d.expectedRevision,d.expectedGeneration,revision];
  }
 }else fail(404,'NOT_FOUND');
 try{
  const r=await db.query(sql,args);
  if(r.rows.length!==1)fail(503,'INTEGRITY');
  if(action==='review')return {candidateId:d.candidateId,decision:d.accept?'accepted':'rejected'};
  const generation=String(r.rows[0].generation);
  if(!/^\d{1,19}$/.test(generation))fail(503,'INTEGRITY');
  return {revisionId:revision,generation};
 }catch(e){
  if(e instanceof IngestionError)throw e;
  if(e.code==='42501')fail(403,'ACCESS_DENIED');
  if(['40001','23505','22023'].includes(e.code))throw conflict(e.code);
  fail(503,'UNAVAILABLE');
 }
}
