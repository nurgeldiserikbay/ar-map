import {IngestionError} from './ingestion.mjs';
import {validBlob} from './blob-cache.mjs';
import {MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
async function read(db,sql,args){
 let r;try{r=await db.query(sql,args)}catch(e){if(e.code==='42501')fail(403,'ACCESS_DENIED');fail(503,'UNAVAILABLE')}
 if(r.rows.length===0)fail(404,'NOT_FOUND');
 if(r.rows.length!==1)fail(503,'INTEGRITY');
 return r.rows[0];
}
function metadata(row,spaceId,mapId,bytes){
 const generation=String(row.generation);
 if(!id(row.revision_id)||!/^(0|[1-9][0-9]{0,18})$/.test(generation)||typeof row.digest!=='string'||!/^[0-9a-f]{64}$/.test(row.digest)||!Number.isInteger(bytes)||bytes<1||bytes>MAX_MAP_BYTES)fail(503,'INTEGRITY');
 return {spaceId,mapId,revision_id:row.revision_id,generation,digest:row.digest,bytes};
}
// Authorization identical to the body read; returns only revision/generation/digest.
export async function loadPublishedMetadata({db,tokenDigest,spaceId,mapId}){
 const row=await read(db,'SELECT * FROM ar_map.published_blob_metadata($1,$2,$3)',[tokenDigest,spaceId,mapId]);
 return metadata(row,spaceId,mapId,row.bytes);
}
export async function loadPublishedBlob({db,cache,tokenDigest,spaceId,mapId}){
 const args=[tokenDigest,spaceId,mapId];
 if(cache){
  const row=await read(db,'SELECT * FROM ar_map.published_blob_metadata($1,$2,$3)',args);
  const m=metadata(row,spaceId,mapId,row.bytes);
  let b;try{b=await cache.get(m)}catch{/* optional cache unavailable */}
  if(validBlob(b,m))return {...m,body:b};
 }
 // On miss, re-authorize and use the latest authoritative head as one snapshot.
 // Never combine bytes from a different revision with earlier metadata.
 const row=await read(db,'SELECT * FROM ar_map.read_published_map($1,$2,$3)',args);
 const m=metadata(row,spaceId,mapId,row.body?.length);
 if(!validBlob(row.body,m))fail(503,'INTEGRITY');
 if(cache)try{await cache.put(m,row.body)}catch{/* DB remains authoritative */}
 return {...m,body:row.body};
}
