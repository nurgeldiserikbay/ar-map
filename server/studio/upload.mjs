// Experimental trusted adapter. No public route or runtime SQL grant yet.
import {createHash,randomUUID} from 'node:crypto';
import {validateMapDraft,MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
import {validateStudioCapture} from '../../contracts/studio-capture-v1.mjs';
import {studioManifestDigest} from '../../contracts/studio-task-v1.mjs';
import {IngestionError,parseStrictJson,parseMapDraftJson,conflict} from '../src/ingestion.mjs';
export const MAX_STUDIO_MANIFEST_BYTES=8192;
export const MAX_STUDIO_UPLOAD_BYTES=4+MAX_STUDIO_MANIFEST_BYTES+MAX_MAP_BYTES;
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=80&&!/[^A-Za-z0-9_-]/.test(v);
const bad=(status,code)=>{throw new IngestionError(status,code)};
export function decodeStudioUpload(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<6||bytes.length>MAX_STUDIO_UPLOAD_BYTES)bad(413,'BODY_SIZE');
 const n=bytes.readUInt32BE(0);
 if(n<1||n>MAX_STUDIO_MANIFEST_BYTES||4+n>=bytes.length||bytes.length-4-n>MAX_MAP_BYTES)bad(413,'BODY_SIZE');
 const manifest=parseStrictJson(bytes.subarray(4,4+n));
 const body=bytes.subarray(4+n);
 try{validateStudioCapture(manifest)}catch{bad(422,'INVALID_CAPTURE')}
 const draft=parseMapDraftJson(body);
 const result=validateMapDraft(draft);
 if(!result.ok)bad(422,result.code);
 if(draft.producer!=='device')bad(422,'INVALID_CAPTURE');
 for(const k of ['spaceId','mapId','frameId','baseRevision'])if(draft[k]!==manifest[k])bad(422,'CAPTURE_BINDING');
 if(draft.landmarks.length!==manifest.quality.landmarks||createHash('sha256').update(body).digest('hex')!==manifest.mapSha256)bad(422,'CAPTURE_BINDING');
 return {manifest,body};
}
export async function submitStudioCapture({db,authorization,spaceId,mapId,taskId,bytes}){
 if(typeof authorization!=='string'||!authorization.startsWith('Bearer '))bad(401,'AUTH_REQUIRED');
 const token=authorization.slice(7);
 if(token.length<43||token.length>128||/[^A-Za-z0-9_-]/.test(token))bad(401,'AUTH_REQUIRED');
 if(![spaceId,mapId,taskId].every(id))bad(400,'REQUEST');
 const {manifest,body}=decodeStudioUpload(bytes);
 if(manifest.spaceId!==spaceId||manifest.mapId!==mapId||manifest.taskId!==taskId)bad(400,'SCOPE');
 const digest=createHash('sha256').update(token).digest('hex');
 try{
  const r=await db.query('SELECT * FROM ar_map.studio_submit($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)',[digest,spaceId,mapId,taskId,manifest.captureId,studioManifestDigest(manifest),JSON.stringify(manifest),randomUUID(),body]);
  const row=r.rows?.[0];
  if(r.rows?.length!==1||!id(row?.candidate_id)||typeof row.replayed!=='boolean')bad(503,'INTEGRITY');
  return {candidateId:row.candidate_id,replayed:row.replayed,state:'quarantined-at-submission',qualityVerified:false};
 }catch(e){
  if(e instanceof IngestionError)throw e;
  if(e.code==='42501')bad(403,'ACCESS_DENIED');
  if(e.code==='40001'||e.code==='23505')throw conflict(e.code);
  if(e.code==='P0429')bad(429,'QUOTA_EXCEEDED');
  if(e.code==='22023')bad(400,'REQUEST');
  bad(503,'UNAVAILABLE');
 }
}
