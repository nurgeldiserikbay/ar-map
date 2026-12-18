// Validate the exact small UI-facing result before presenting untrusted claims.
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=80&&!/[^A-Za-z0-9_-]/.test(v);
const num=(v,a,b)=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
const int=(v,a,b)=>Number.isInteger(v)&&num(v,a,b);
const nullable=(v,a,b)=>v===null||num(v,a,b);
export function workerPage(data,after=null){
 if(!Array.isArray(data?.workers)||data.workers.length>100)throw Error('Invalid workers');
 let prev=after;
 for(const w of data.workers){
  if(!id(w.actorId)||!['owner','reviewer','contributor'].includes(w.role)||(prev!==null&&w.actorId<=prev))throw Error('Invalid workers');
  prev=w.actorId;
 }
 if(data.next!==null&&(data.workers.length!==100||data.next!==prev))throw Error('Invalid cursor');
 return {workers:data.workers.map(w=>({actorId:w.actorId,role:w.role})),next:data.next};
}
export function qualityRows(q,digest,landmarks,extents){
 const s=q?.serverComputed,d=q?.deviceReported;
 if(q?.schema!==1||q.qualityVerified!==false||q.mapSha256!==digest||!s||!d||s.landmarks!==landmarks||!int(s.descriptorCount,0,landmarks)||!Array.isArray(s.extentsM)||s.extentsM.length!==3||!s.extentsM.every((x,i)=>num(x,0,2000)&&Math.abs(x-extents[i])<1e-8))throw Error('Invalid quality binding');
 if(!['android','ios','web','unity-android','unity-ios'].includes(d.platform)||!['arcore','arkit','webxr','native-vo','wasm-vo','marker'].includes(d.provider)||!int(d.durationMs,1,86400000)||!int(d.frames,1,10000000)||!int(d.trackingFrames,0,d.frames)||!num(d.trackingFraction,0,1)||Math.abs(d.trackingFraction-d.trackingFrames/d.frames)>1e-12||!nullable(d.coverage,0,1)||!nullable(d.positionSigmaM,0,1000)||typeof d.calibrationClaim!=='boolean'||(d.calibrationClaim&&d.positionSigmaM===null))throw Error('Invalid device metrics');
 const pct=v=>v===null?'Unknown':(100*v).toFixed(1)+'%';
 return {server:[['Landmarks',String(s.landmarks)],['Descriptors',String(s.descriptorCount)],['X / Y / Z extent',s.extentsM.map(x=>x.toFixed(2)+' m').join(' / ')]],device:[['Platform / provider',d.platform+' / '+d.provider],['Duration',(d.durationMs/1000).toFixed(1)+' s'],['Tracked frames',d.trackingFrames+' / '+d.frames+' ('+pct(d.trackingFraction)+')'],['Estimated coverage',pct(d.coverage)],['Position sigma (claimed)',d.positionSigmaM===null?'Unknown':d.positionSigmaM.toFixed(3)+' m'],['Calibration claim',d.calibrationClaim?'Reported, not verified':'Not reported']]};
}

export function headMetadata(headers){
 const revisionId=headers.get('x-map-revision'),raw=headers.get('x-map-generation'),digest=headers.get('x-map-sha256');
 const generation=Number(raw);
 if(!id(revisionId)||typeof raw!=='string'||!/^[1-9][0-9]{0,15}$/.test(raw)||!Number.isSafeInteger(generation)||generation>=Number.MAX_SAFE_INTEGER||!(/^[0-9a-f]{64}$/.test(digest??''))||headers.get('etag')!=='"'+digest+'"')throw Error('Invalid head metadata');
 return {revisionId,generation};
}
export function rollbackReceipt(data,target,expectedGeneration){
 if(data?.revisionId!==target||data.generation!==String(expectedGeneration+1))throw Error('Invalid rollback receipt');
 return {revisionId:data.revisionId,generation:data.generation};
}
