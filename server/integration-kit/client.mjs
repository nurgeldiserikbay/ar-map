// Trusted game backend only. No browser bundling or private key exposure.
import {createHash} from 'node:crypto';
import {parseStrictJson,parseMapDraftJson} from '../src/ingestion.mjs';
import {validateMapDraft,MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const tokenOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
export class IntegrationError extends Error{
 constructor(code){super(code);this.name='IntegrationError';this.code=code}
}
const fail=code=>{throw new IntegrationError(code)};
function origin(value){
 let u;try{u=new URL(value)}catch{fail('INVALID_CONFIG')}
 if(u.username||u.password||u.pathname!=='/'||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)))fail('INVALID_CONFIG');
 return u.origin;
}
async function bounded(res,max){
 const raw=res.headers.get('content-length');
 if(raw!==null&&(!/^\d+$/.test(raw)||Number(raw)>max)){await res.body?.cancel().catch(()=>{});fail('INVALID_RESPONSE')}
 if(!res.body)fail('INVALID_RESPONSE');
 const reader=res.body.getReader();let n=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max)fail('INVALID_RESPONSE');chunks.push(Buffer.from(value))}return Buffer.concat(chunks,n)}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
function exact(x,keys){return x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))}
function generation(s){if(typeof s!=='string'||!/^(0|[1-9]\d{0,15})$/.test(s)||!Number.isSafeInteger(Number(s)))fail('INVALID_RESPONSE');return Number(s)}
const errorFor=s=>s===401||s===403?'UNAUTHORIZED':s===404?'NOT_FOUND':s===429?'RATE_LIMITED':s===409?'CONFLICT':s>=500?'UNAVAILABLE':'INVALID_RESPONSE';
export function createGameIntegration({identityUrl,apiUrl,signer,fetchImpl=globalThis.fetch,timeoutMs=10000,now=()=>Date.now()}){
 const identity=origin(identityUrl),api=origin(apiUrl);
 if(typeof signer?.signForAuthenticatedActor!=='function'||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)fail('INVALID_CONFIG');
 async function call(base,path,options,status,limit,signal,parse){
  const deadline=AbortSignal.timeout(timeoutMs);
  try{
   const res=await fetchImpl(base+path,{...options,redirect:'error',credentials:'omit',cache:'no-store',signal:signal?AbortSignal.any([signal,deadline]):deadline});
   if(res.status!==status){await res.body?.cancel().catch(()=>{});fail(errorFor(res.status))}
   if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(res.headers.get('content-type')??'')){await res.body?.cancel().catch(()=>{});fail('INVALID_RESPONSE')}
   const bytes=await bounded(res,limit);let value;try{value=limit===MAX_MAP_BYTES?parseMapDraftJson(bytes):parseStrictJson(bytes)}catch{fail('INVALID_RESPONSE')}
   return parse(value,res.headers,bytes);
  }catch(e){if(e instanceof IntegrationError)throw e;if(signal?.aborted)fail('CANCELLED');if(deadline.aborted)fail('TIMEOUT');fail('UNAVAILABLE')}
 }
 return Object.freeze({
  // actorId MUST come from the game's verified authenticated server principal.
  async exchangeForAuthenticatedActor(actorId,signal){
   if(!id(actorId))fail('INVALID_ARGUMENT');
   const assertion=signer.signForAuthenticatedActor(actorId);
   return call(identity,'/v1/session/exchange',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({assertion})},201,4096,signal,(v)=>{
    const expires=Date.parse(v?.expiresAt);
    if(!exact(v,['sessionId','token','expiresAt'])||!id(v.sessionId)||!tokenOk(v.token)||typeof v.expiresAt!=='string'||!Number.isFinite(expires)||expires<=now()||expires>now()+16*60*1000)fail('INVALID_RESPONSE');
    return Object.freeze({sessionId:v.sessionId,token:v.token,expiresAt:v.expiresAt});
   });
  },
  async loadMapContext({spaceId,mapId,token},signal){
   if(!id(spaceId)||!id(mapId)||!tokenOk(token))fail('INVALID_ARGUMENT');
   return call(api,'/v1/spaces/'+spaceId+'/maps/'+mapId+'/head',{method:'GET',headers:{authorization:'Bearer '+token}},200,MAX_MAP_BYTES,signal,(v,h,bytes)=>{
    const revision=h.get('x-map-revision'),digest=h.get('x-map-sha256'),gen=generation(h.get('x-map-generation'));
    if(!id(revision)||gen<1||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest)||createHash('sha256').update(bytes).digest('hex')!==digest||!validateMapDraft(v).ok||v.spaceId!==spaceId||v.mapId!==mapId||!id(v.frameId)||v.producer!=='device')fail('INVALID_RESPONSE');
    return Object.freeze({context:Object.freeze({spaceId,mapId,frameId:v.frameId,mapRevision:revision,generation:gen}),draft:v,digest});
   });
  }
 });
}
