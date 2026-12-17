import {IngestionError} from '../src/ingestion.mjs';
import {summarizeReviewQuality} from './review-quality.mjs';
import {validBlob} from '../src/blob-cache.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
export async function studioReviewPayload({db,digest,spaceId,mapId,candidateId,kind='payload'}){
 if(!['payload','quality'].includes(kind))fail(400,'REQUEST');
 if(![spaceId,mapId,candidateId].every(id)||typeof digest!=='string'||!/^[0-9a-f]{64}$/.test(digest))fail(400,'REQUEST');
 let r;
 try{r=await db.query('SELECT * FROM ar_map.studio_review_payload($1,$2,$3,$4)',[digest,spaceId,mapId,candidateId])}
 catch(e){if(e.code==='42501')fail(403,'ACCESS_DENIED');fail(503,'UNAVAILABLE')}
 if(r.rows.length===0)fail(404,'NOT_FOUND');
 if(r.rows.length!==1)fail(503,'INTEGRITY');
 const row=r.rows[0];
 if(typeof row.digest!=='string'||!/^[0-9a-f]{64}$/.test(row.digest)||!Number.isInteger(row.bytes)||!validBlob(row.body,row))fail(503,'INTEGRITY');
 if(kind==='quality'){
  try{return summarizeReviewQuality({body:row.body,digest:row.digest,manifest:row.manifest,manifestDigest:row.manifest_digest,spaceId,mapId})}catch{fail(503,'INTEGRITY')}
 }
 return {body:row.body,digest:row.digest};
}
