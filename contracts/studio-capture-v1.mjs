// Studio capture manifest v1: untrusted metadata, never authorization or attestation.
import {createHash} from 'node:crypto';
const id=/^[A-Za-z0-9_-]{1,80}$/;
const digest=/^[a-f0-9]{64}$/;
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const ident=v=>typeof v==='string'&&id.test(v)&&!/[\r\n]/.test(v);
const number=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const nullable=(v,p)=>v===null||p(v);
const enumOf=(v,values)=>values.includes(v);
const assert=(ok,field)=>{if(!ok)throw new TypeError('INVALID_CAPTURE_MANIFEST: '+field)};
export function validateStudioCapture(m){
 assert(exact(m,['schema','captureId','taskId','spaceId','mapId','frameId','baseRevision','generation','mapSha256','platform','provider','buildId','durationMs','quality']),'fields');
 assert(m.schema===1,'schema');
 for(const k of ['captureId','taskId','spaceId','mapId','frameId','buildId'])assert(ident(m[k]),k);
 assert(nullable(m.baseRevision,ident),'baseRevision');
 assert(integer(m.generation,0,Number.MAX_SAFE_INTEGER),'generation');
 assert(typeof m.mapSha256==='string'&&m.mapSha256.length===64&&digest.test(m.mapSha256),'mapSha256');
 assert(enumOf(m.platform,['android','ios','web','unity-android','unity-ios']),'platform');
 assert(enumOf(m.provider,['arcore','arkit','webxr','native-vo','wasm-vo','marker']),'provider');
 const providers={android:['arcore','native-vo','marker'],ios:['arkit','native-vo','marker'],web:['webxr','wasm-vo','marker'],'unity-android':['arcore','native-vo','marker'],'unity-ios':['arkit','native-vo','marker']};
 assert(providers[m.platform].includes(m.provider),'provider/platform');
 assert(integer(m.durationMs,1,86400000),'durationMs');
 const q=m.quality;
 assert(exact(q,['frames','trackingFrames','landmarks','coverage','positionSigmaM','calibrated']),'quality');
 assert(integer(q.frames,1,10000000),'frames');
 assert(integer(q.trackingFrames,0,q.frames),'trackingFrames');
 assert(integer(q.landmarks,1,10000),'landmarks');
 assert(nullable(q.coverage,v=>number(v,0,1)),'coverage');
 assert(nullable(q.positionSigmaM,v=>number(v,0,1000)),'positionSigmaM');
 assert(typeof q.calibrated==='boolean'&&(!q.calibrated||q.positionSigmaM!==null),'calibrated');
 return m;
}
export function verifyStudioCaptureBinding(manifest, map, bytes, context){
 validateStudioCapture(manifest);
 assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=10*1024*1024,'map bytes');
 let parsed;try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{throw new TypeError('INVALID_CAPTURE_MANIFEST: map bytes')}
 // Use the parsed bytes, not a separately supplied map object, for scope checks.
 assert(parsed&&typeof parsed==='object'&&!Array.isArray(parsed),'map');
 assert(createHash('sha256').update(bytes).digest('hex')===manifest.mapSha256,'digest');
 for(const k of ['spaceId','mapId','frameId','baseRevision'])assert(parsed[k]===manifest[k]&&map?.[k]===manifest[k],'map '+k);
 assert(parsed.schema===1&&parsed.producer==='device'&&Array.isArray(parsed.landmarks)&&parsed.landmarks.length===manifest.quality.landmarks,'map draft');
 for(const k of ['taskId','spaceId','mapId','frameId','baseRevision','generation'])assert(context?.[k]===manifest[k],'context '+k);
 // Caller must separately authorize task/actor/project, validate exact map bytes
 // with existing ingestion validator, and enforce current head CAS.
 return {captureId:manifest.captureId,mapSha256:manifest.mapSha256,reviewRequired:true,qualityVerified:false};
}
