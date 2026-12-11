import {fileBlobKey} from './blob-cache.mjs';
import {objectKey} from './s3-blob.mjs';
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
// Read-only transformation. No deletion or operator attestation is implied.
export function erasureInventory(plan){
 if(!plan||!id(plan.spaceId)||plan.state!=='revoked'||typeof plan.planDigest!=='string'||plan.planDigest.length!==64||/[^a-f0-9]/.test(plan.planDigest)||!Array.isArray(plan.blobs)||plan.blobs.length>100000)throw Error('INVALID_ERASURE_PLAN');
 const seen=new Set(),objects=[];
 for(const m of plan.blobs){
  if(!m||m.spaceId!==plan.spaceId||!id(m.mapId)||!id(m.revision_id))throw Error('INVALID_ERASURE_PLAN');
  const local=fileBlobKey(m),cloud=objectKey(m);
  if(seen.has(cloud))throw Error('INVALID_ERASURE_PLAN');seen.add(cloud);
  objects.push({local,cloud});
 }
 return {spaceId:plan.spaceId,planDigest:plan.planDigest,objects};
}
