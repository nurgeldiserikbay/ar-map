// Derived structure is server-computed from integrity-checked map bytes.
import {validateMapDraft} from '../../contracts/map-v1.mjs';
import {validateStudioCapture} from '../../contracts/studio-capture-v1.mjs';
import {studioManifestDigest} from '../../contracts/studio-task-v1.mjs';
import {parseMapDraftJson} from '../src/ingestion.mjs';
export function summarizeReviewQuality({body,digest,manifest,manifestDigest,spaceId,mapId}){
 validateStudioCapture(manifest);
 if(studioManifestDigest(manifest)!==manifestDigest||manifest.mapSha256!==digest)throw Error('Manifest integrity');
 const d=parseMapDraftJson(body);
 if(!validateMapDraft(d).ok||d.producer!=='device'||d.spaceId!==spaceId||d.mapId!==mapId||d.landmarks.length!==manifest.quality.landmarks||!['spaceId','mapId','frameId','baseRevision'].every(k=>d[k]===manifest[k]))throw Error('Map binding');
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];let descriptors=0;
 for(const p of d.landmarks){for(let i=0;i<3;i++){min[i]=Math.min(min[i],p.position[i]);max[i]=Math.max(max[i],p.position[i])}if(p.descriptor!==null)descriptors++}
 const q=manifest.quality;
 return {schema:1,qualityVerified:false,mapSha256:digest,serverComputed:{landmarks:d.landmarks.length,descriptorCount:descriptors,extentsM:max.map((v,i)=>v-min[i])},deviceReported:{platform:manifest.platform,provider:manifest.provider,durationMs:manifest.durationMs,frames:q.frames,trackingFrames:q.trackingFrames,trackingFraction:q.trackingFrames/q.frames,coverage:q.coverage,positionSigmaM:q.positionSigmaM,calibrationClaim:q.calibrated}};
}
