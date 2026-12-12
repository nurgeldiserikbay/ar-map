import {randomUUID} from 'node:crypto';
import {IngestionError,parseStrictJson,conflict} from './ingestion.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export async function administerSpace({db,digest,action,spaceId,targetId,bytes}){
 let sql,args,result;
 if(action==='create'){
  const d=parseStrictJson(bytes);if(!exact(d,['scope'])||!['home','venue'].includes(d.scope))fail(400,'REQUEST');
  const spaceId=randomUUID();sql='SELECT ar_map.create_space($1,$2,$3) AS id';args=[digest,spaceId,d.scope];result={spaceId};
 }else if(action==='map'){
  const d=parseStrictJson(bytes);if(!exact(d,[]))fail(400,'REQUEST');
  const mapId=randomUUID(),frameId=randomUUID();sql='SELECT ar_map.create_empty_map($1,$2,$3,$4) AS id';args=[digest,spaceId,mapId,frameId];result={mapId,frameId,generation:'0'};
 }else if(action==='member'){
  const d=parseStrictJson(bytes);if(!id(targetId)||!exact(d,['role'])||!['reader','contributor','reviewer'].includes(d.role))fail(400,'REQUEST');
  sql='SELECT ar_map.set_space_member($1,$2,$3,$4)';args=[digest,spaceId,targetId,d.role];result={};
 }else if(action==='remove'){
  if(!id(targetId))fail(400,'REQUEST');sql='SELECT ar_map.remove_space_member($1,$2,$3)';args=[digest,spaceId,targetId];result={};
 }else if(action==='revoke'){
  sql='SELECT ar_map.revoke_space($1,$2)';args=[digest,spaceId];result={};
 }else fail(404,'NOT_FOUND');
 try{await db.query(sql,args)}catch(e){if(e.code==='P0429')fail(429,'QUOTA_EXCEEDED');if(e.code==='42501')fail(403,'ACCESS_DENIED');if(['23505','40001'].includes(e.code))throw conflict(e.code);if(['22023','23514','23502'].includes(e.code))fail(400,'REQUEST');fail(503,'UNAVAILABLE')}
 return result;
}
