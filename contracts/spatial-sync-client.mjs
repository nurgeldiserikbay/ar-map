// Engine-independent, fixed map context. No background work or pose interpolation.
import {SdkTransportError,LOCAL_CONVENTION} from './sdk-anchor-client.mjs';
const fail=(code,retryable=false)=>{throw new SdkTransportError(code,retryable)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const dec=x=>typeof x==='string'&&x.length<=19&&/^(0|[1-9][0-9]*)$/.test(x)&&!/[^0-9]/.test(x)&&BigInt(x)<=9223372036854775807n;
const vec=(a,n,m)=>Array.isArray(a)&&a.length===n&&Array.from(a).every(x=>Number.isFinite(x)&&Math.abs(x)<=m);
const kinds=new Set(['create','update','delete']);
export function createSpatialSyncClient({baseUrl,context,getToken,fetchImpl=globalThis.fetch,timeoutMs=10000,maxAnchors=10000,maxPages=256}){
 let u;try{u=new URL(baseUrl)}catch{fail('INVALID_ARGUMENT')}
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))fail('INVALID_ARGUMENT');
 if(!context||![context.spaceId,context.mapId,context.frameId,context.mapRevision].every(id)||!Number.isSafeInteger(context.generation)||context.generation<0||typeof getToken!=='function'||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000||!Number.isInteger(maxAnchors)||maxAnchors<1||maxAnchors>10000||!Number.isInteger(maxPages)||maxPages<1||maxPages>256)fail('INVALID_ARGUMENT');
 const c=Object.freeze({...context}),generation=String(c.generation),root=u.origin+'/v1/spaces/'+c.spaceId+'/maps/'+c.mapId;
 let state='idle',records=new Map(),cursor=null,busy=false,closed=false,operation;
 const check=signal=>{if(closed||signal.aborted)fail('CANCELLED')};
 function snapshot(){
  return Object.freeze({status:state,context:c,cursor:state==='ready'?cursor:null,anchors:Object.freeze(state==='ready'?[...records.values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0):[])});
 }
 function assertContext(d){
  if(d.frameId!==c.frameId||d.mapRevision!==c.mapRevision||d.generation!==generation)fail('REVISION_MISMATCH');
 }
 function record(d){
  if(!d||d.schema!==2||d.convention!=='RH_Y_UP'||d.spaceId!==c.spaceId||d.mapId!==c.mapId||!id(d.anchorId)||!id(d.createdRevision)||!id(d.mapRevision)||!id(d.frameId)||!dec(d.generation)||!dec(d.anchorVersion)||d.anchorVersion==='0'||!vec(d.t,3,1000)||!vec(d.q,4,1)||Math.abs(Math.hypot(...d.q)-1)>1e-6||d.covariance6!==null)fail('INTERNAL');
  assertContext(d);
  return Object.freeze({id:d.anchorId,anchorVersion:d.anchorVersion,createdRevision:d.createdRevision,mapRevision:c.mapRevision,generation:c.generation,covariance6:null,pose:Object.freeze({parent:Object.freeze({kind:'map',id:c.frameId,revision:c.mapRevision,convention:LOCAL_CONVENTION}),child:Object.freeze({kind:'anchor',id:d.anchorId,revision:d.createdRevision,convention:LOCAL_CONVENTION}),t:Object.freeze([...d.t]),q:Object.freeze([...d.q])})});
 }
 async function request(path,token,signal){
  check(signal);
  const deadline=AbortSignal.timeout(timeoutMs),combined=AbortSignal.any([signal,deadline]);
  try{
   const r=await fetchImpl(root+path,{method:'GET',headers:{authorization:'Bearer '+token,accept:'application/json'},cache:'no-store',credentials:'omit',redirect:'error',signal:combined});
   if(!r.ok){await r.body?.cancel();if(r.status===401||r.status===403)fail('UNAUTHORIZED');if(r.status===404)fail('NOT_FOUND');if(r.status===429)fail('RATE_LIMITED',true);if(r.status>=500)fail('NETWORK',true);fail('INTERNAL')}
   if(!r.body)fail('INTERNAL');
   const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let text='',n=0,complete=false;
   try{for(;;){const chunk=await reader.read();if(chunk.done){complete=true;break}n+=chunk.value.byteLength;if(n>262144)fail('INTERNAL');text+=decoder.decode(chunk.value,{stream:true})}text+=decoder.decode()}
   finally{if(!complete)await reader.cancel().catch(()=>{});reader.releaseLock()}
   check(signal);if(deadline.aborted)fail('NETWORK',true);
   try{return JSON.parse(text)}catch{fail('INTERNAL')}
  }catch(e){check(signal);if(deadline.aborted)fail('NETWORK',true);if(e instanceof SdkTransportError)throw e;fail('NETWORK',true)}
 }
 function feed(d,after){
  if(!d||!['ok','reset'].includes(d.status)||!id(d.frameId)||!(d.mapRevision===null||id(d.mapRevision))||!dec(d.generation)||!dec(d.cursor)||!Array.isArray(d.events)||d.events.length>50||typeof d.hasMore!=='boolean')fail('INTERNAL');
  assertContext(d);
  if(d.status==='reset'){if(d.events.length||d.hasMore||after!==null)fail('REVISION_MISMATCH');return d}
  if(after===null)fail('INTERNAL');
  let seq=BigInt(after);
  for(const e of d.events){if(!e||!dec(e.cursor)||BigInt(e.cursor)!==++seq||!id(e.anchorId)||!dec(e.anchorVersion)||e.anchorVersion==='0'||!kinds.has(e.kind))fail('INTERNAL')}
  if(BigInt(d.cursor)!==seq||d.hasMore&&!d.events.length)fail('INTERNAL');return d;
 }
 async function refresh(signal){
  if(closed||signal?.aborted)fail('CANCELLED');if(busy)fail('BUSY');
  busy=true;state='syncing';operation=new AbortController();const active=signal?AbortSignal.any([signal,operation.signal]):operation.signal;
  try{
   const tokenDeadline=AbortSignal.timeout(timeoutMs),tokenSignal=AbortSignal.any([active,tokenDeadline]);
   // Provider must honor abort. Pin one token for the whole transaction-like refresh.
   const token=await getToken(tokenSignal);check(active);if(tokenDeadline.aborted)fail('NETWORK',true);
   if(typeof token!=='string'||token.length<43||token.length>128||/[^A-Za-z0-9_-]/.test(token))fail('UNAUTHORIZED');
   let next=cursor,work=new Map(records);
   if(next===null){
    work.clear();const baseline=feed(await request('/changes',token,active),null);next=baseline.cursor;
    let after=null,finished=false;
    for(let page=0;page<maxPages;page++){
     const p=await request('/anchors?limit=50'+(after===null?'':'&cursor='+after),token,active);
     if(!p||!Array.isArray(p.anchors)||p.anchors.length>50||!(p.cursor===null||id(p.cursor)))fail('INTERNAL');
     let last=after;
     for(const item of p.anchors){const a=record(item);if(last!==null&&a.id<=last||work.has(a.id))fail('INTERNAL');work.set(a.id,a);last=a.id;if(work.size>maxAnchors)fail('CAPACITY')}
     if(p.cursor===null){finished=true;break}
     if(p.anchors.length!==50||p.cursor!==last||p.cursor===after)fail('INTERNAL');after=p.cursor;
    }
    if(!finished)fail('CAPACITY');
   }
   let caughtUp=false;
   for(let i=0;i<maxPages;i++){
    const p=feed(await request('/changes?generation='+generation+'&cursor='+next+'&limit=50',token,active),next);
    // Resolve latest version once per affected ID, not historical poses.
    const affected=new Map();for(const e of p.events)affected.set(e.anchorId,e);
    for(const [anchorId,event] of affected){
     if(event.kind==='delete'){work.delete(anchorId);continue}
     try{
      const a=record(await request('/anchors/'+anchorId,token,active));
      if(a.id!==anchorId||BigInt(a.anchorVersion)<BigInt(event.anchorVersion))fail('INTERNAL');
      work.set(anchorId,a);if(work.size>maxAnchors)fail('CAPACITY');
     }catch(e){if(e instanceof SdkTransportError&&e.code==='NOT_FOUND')work.delete(anchorId);else throw e}
    }
    next=p.cursor;if(!p.hasMore){caughtUp=true;break}
   }
   if(!caughtUp)fail('CAPACITY');
   // Final generation/auth recheck after resolving anchors. More events are
   // left for the next refresh; never advance past unprocessed changes.
   feed(await request('/changes?generation='+generation+'&cursor='+next+'&limit=50',token,active),next);
   check(active);records=work;cursor=next;state='ready';return snapshot();
  }catch(e){
   // Hide stale snapshots. Only transient failures retain private checkpoint
   // in memory; caller must dispose on account change and not persist it.
   if(closed||active.aborted){state=closed?'closed':'stale';if(closed){records.clear();cursor=null}fail('CANCELLED')}
   const err=e instanceof SdkTransportError?e:new SdkTransportError('NETWORK',true);
   if(!err.retryable){records.clear();cursor=null}
   state=err.code==='UNAUTHORIZED'?'unauthorized':err.code==='REVISION_MISMATCH'?'reset':'stale';throw err;
  }finally{busy=false;operation=undefined}
 }
 return Object.freeze({snapshot,refresh,close(){closed=true;operation?.abort();records.clear();cursor=null;state='closed'}});
}
