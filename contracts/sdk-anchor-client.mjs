// Reference transport, shared contract layer; no camera or engine dependencies.
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const gen=x=>Number.isSafeInteger(x)&&x>=0;
const vec=(a,n,m)=>Array.isArray(a)&&a.length===n&&Array.from(a).every(x=>Number.isFinite(x)&&Math.abs(x)<=m);
const rigid=(t,q)=>vec(t,3,1000)&&vec(q,4,1)&&Math.abs(Math.hypot(...q)-1)<=1e-6;
export class SdkTransportError extends Error{
 constructor(code,retryable=false,reason){super(code);this.code=code;this.retryable=retryable;if(reason!==undefined)this.reason=reason}
}
const fail=(code,retryable=false,reason)=>{throw new SdkTransportError(code,retryable,reason)};
// sdk-server-v1: 409 body may carry reason. STALE_VERSION = re-read then retry with
// fresh state; IDEMPOTENCY_CONFLICT = key reused for a different request (new key).
// Unknown or missing reason stays undefined: treat like STALE_VERSION.
export const CONFLICT_REASONS=Object.freeze(['STALE_VERSION','IDEMPOTENCY_CONFLICT']);
async function conflictReason(r){
 try{
  if(!r.body)return undefined;
  const reader=r.body.getReader();let size=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256){await reader.cancel();return undefined}chunks.push(value)}}finally{reader.releaseLock()}
  const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength}
  const d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  return d&&typeof d==='object'&&CONFLICT_REASONS.includes(d.reason)?d.reason:undefined;
 }catch{return undefined}
}
// Per-anchor edit version (anchor-lifecycle-v1): positive decimal string, int64.
const version=x=>typeof x==='string'&&x.length<=19&&!/[^0-9]/.test(x)&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
export const LOCAL_CONVENTION='ar-map/local-rh-y-up/v1';
export function createAnchorClient({baseUrl,context,getToken,fetchImpl=globalThis.fetch,timeoutMs=10000}){
 let u;try{u=new URL(baseUrl)}catch{fail('INVALID_ARGUMENT')}
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))))fail('INVALID_ARGUMENT');
 if(!context||![context.spaceId,context.mapId,context.frameId,context.mapRevision].every(id)||!gen(context.generation)||typeof getToken!=='function'||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)fail('INVALID_ARGUMENT');
 const c=Object.freeze({...context});
 const path=u.origin+'/v1/spaces/'+c.spaceId+'/maps/'+c.mapId+'/anchors';
 async function request(url,options,signal){
  if(signal?.aborted)fail('CANCELLED');
  const deadline=AbortSignal.timeout(timeoutMs);
  const combined=signal?AbortSignal.any([signal,deadline]):deadline;
  try{
   // Token provider must itself honor the supplied abort signal.
   const token=await getToken(combined);
   if(combined.aborted)fail(signal?.aborted?'CANCELLED':'NETWORK',!signal?.aborted);
   if(typeof token!=='string'||token.length<43||token.length>128||/[^A-Za-z0-9_-]/.test(token))fail('UNAUTHORIZED');
   const r=await fetchImpl(url,{...options,headers:{...options.headers,authorization:'Bearer '+token},redirect:'error',credentials:'omit',cache:'no-store',signal:combined});
   if(combined.aborted)fail(signal?.aborted?'CANCELLED':'NETWORK',!signal?.aborted);
   if(!r.ok){if(r.status===409)fail('CONFLICT',false,await conflictReason(r));await r.body?.cancel();if(r.status===401||r.status===403)fail('UNAUTHORIZED');if(r.status===404)fail('NOT_FOUND');if(r.status===429)fail('RATE_LIMITED',r.headers?.get?.('retry-after')!==null);if(r.status>=500)fail('NETWORK',true);fail('INVALID_ARGUMENT')}
   if(!r.body)fail('INTERNAL');
   const reader=r.body.getReader();let size=0;const chunks=[];
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();fail('INTERNAL')}chunks.push(value)}}finally{reader.releaseLock()}
   const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.byteLength}
   if(combined.aborted)fail(signal?.aborted?'CANCELLED':'NETWORK',!signal?.aborted);
   try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{fail('INTERNAL')}
  }catch(e){if(signal?.aborted)fail('CANCELLED');if(deadline.aborted)fail('NETWORK',true);if(e instanceof SdkTransportError)throw e;fail('NETWORK',true)}
 }
 return Object.freeze({
  async create(input,signal){
   if(!input||!id(input.idempotencyKey)||!rigid(input.t,input.q))fail('INVALID_ARGUMENT');
   const d=await request(path,{method:'POST',headers:{'content-type':'application/json','idempotency-key':input.idempotencyKey},body:JSON.stringify({schema:2,convention:'RH_Y_UP',frameId:c.frameId,mapRevision:c.mapRevision,generation:c.generation,t:input.t,q:input.q})},signal);
   if(!d||!id(d.anchorId)||typeof d.replayed!=='boolean')fail('INTERNAL');return {anchorId:d.anchorId,replayed:d.replayed};
  },
  async resolve(anchorId,signal){
   if(!id(anchorId))fail('INVALID_ARGUMENT');
   const d=await request(path+'/'+anchorId,{method:'GET'},signal);
   if(!d||d.schema!==2||d.convention!=='RH_Y_UP'||d.anchorId!==anchorId||d.spaceId!==c.spaceId||d.mapId!==c.mapId||!id(d.createdRevision)||!id(d.mapRevision)||!id(d.frameId)||typeof d.generation!=='string'||d.generation.length>16||/[^0-9]/.test(d.generation)||!/^(0|[1-9][0-9]*)$/.test(d.generation)||!gen(Number(d.generation))||!rigid(d.t,d.q)||d.covariance6!==null)fail('INTERNAL');
   if(d.frameId!==c.frameId||d.mapRevision!==c.mapRevision||Number(d.generation)!==c.generation)fail('REVISION_MISMATCH');
   if(!version(d.anchorVersion))fail('INTERNAL');
   return {id:anchorId,anchorVersion:d.anchorVersion,pose:{parent:{kind:'map',id:c.frameId,revision:c.mapRevision,convention:LOCAL_CONVENTION},child:{kind:'anchor',id:anchorId,revision:d.createdRevision,convention:LOCAL_CONVENTION},t:d.t,q:d.q},createdRevision:d.createdRevision,mapRevision:c.mapRevision,generation:c.generation,covariance6:null};
  },
  // anchor-lifecycle-v1: compare-and-set on map head and anchor version. No
  // automatic retry: 409 CONFLICT means re-read (resolve or sync) first. A
  // repeated DELETE with the same prior version on the same head succeeds.
  async update(input,signal){
   if(!input||!id(input.anchorId)||!version(input.anchorVersion)||!rigid(input.t,input.q))fail('INVALID_ARGUMENT');
   return mutation(input.anchorId,'PATCH',{mapRevision:c.mapRevision,generation:c.generation,anchorVersion:input.anchorVersion,t:input.t,q:input.q},false,signal);
  },
  async remove(input,signal){
   if(!input||!id(input.anchorId)||!version(input.anchorVersion))fail('INVALID_ARGUMENT');
   return mutation(input.anchorId,'DELETE',{mapRevision:c.mapRevision,generation:c.generation,anchorVersion:input.anchorVersion},true,signal);
  }
 });
 async function mutation(anchorId,method,body,deleted,signal){
  const d=await request(path+'/'+anchorId,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)},signal);
  if(!d||d.anchorId!==anchorId||!version(d.anchorVersion)||d.deleted!==deleted||BigInt(d.anchorVersion)!==BigInt(body.anchorVersion)+1n)fail('INTERNAL');
  return {anchorId,anchorVersion:d.anchorVersion,deleted};
 }
}
