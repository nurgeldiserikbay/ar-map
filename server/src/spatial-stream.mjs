import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {IngestionError} from './ingestion.mjs';
import {spatialFeed} from './spatial-feed.mjs';
const route=/^\/v1\/spaces\/([A-Za-z0-9_-]{1,80})\/maps\/([A-Za-z0-9_-]{1,80})\/stream(?:\?([^#]{0,256}))?$/;
const fail=(status,code)=>{throw new IngestionError(status,code)};
function errorResponse(res,status,code){
 const body=Buffer.from(JSON.stringify({code}));
 res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':body.length,'cache-control':'no-store','x-content-type-options':'nosniff','connection':'close',...(code==='RATE_LIMITED'?{'retry-after':'60'}:{})});
 res.end(body);
}
export function createSpatialStreamHandler({db,requestGuard=undefined,metrics=undefined,maxStreams=8,maxPerToken=2,maxPerActor=undefined,pollMs=2000,lifetimeMs=25000,peerOf=req=>req.socket.remoteAddress}){
 if(maxPerActor===undefined)maxPerActor=Math.min(maxStreams,Math.max(maxPerToken,4));
 if(!Number.isInteger(maxStreams)||maxStreams<1||maxStreams>64||!Number.isInteger(maxPerToken)||maxPerToken<1||maxPerToken>maxStreams||!Number.isInteger(maxPerActor)||maxPerActor<maxPerToken||maxPerActor>maxStreams||!Number.isInteger(pollMs)||pollMs<1||pollMs>10000||!Number.isInteger(lifetimeMs)||lifetimeMs<pollMs||lifetimeMs>60000)throw Error('INVALID_STREAM_CONFIG');
 let active=0,pending=0;const byToken=new Map(),byActor=new Map();
 async function handle(req,res,match){
  let key,actor,acquired=false,admitting=false,timer,closeMetric;
  const controller=new AbortController(),signal=controller.signal;
  const cancel=()=>controller.abort();
  res.once('close',cancel);
  function send(event,value){
   if(signal.aborted||res.destroyed||res.writableEnded)return false;
   const data='event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n';
   if(Buffer.byteLength(data)>32768||!res.write(data)){res.destroy();cancel();return false}
   return true;
  }
  try{
   requestGuard?.peer(peerOf(req));
   if(req.method!=='GET')fail(405,'METHOD');
   if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))fail(400,'REQUEST');
   const auth=req.headers.authorization;
   if(typeof auth!=='string'||!/^Bearer [A-Za-z0-9_-]{43,128}$/.test(auth))fail(401,'AUTH_REQUIRED');
   key=createHash('sha256').update(auth.slice(7)).digest('hex');
   if(active+pending>=maxStreams)fail(503,'BUSY');
   if((byToken.get(key)??0)>=maxPerToken)fail(429,'RATE_LIMITED');
   // Bound in-flight authorization separately from established streams. Keep the
   // reservation until all initial DB work completes, including on disconnect.
   pending++;admitting=true;
   if(requestGuard){
    await requestGuard.actor(key,'read');
    // One actor may hold up to five sessions; limit streams per actor, not only per token.
    if(requestGuard.principal)actor=await requestGuard.principal(key);
    if(actor!==undefined&&(byActor.get(actor)??0)>=maxPerActor)fail(429,'RATE_LIMITED');
   }
   const [,spaceId,mapId,query]=match;let params=new URLSearchParams(query??'');
   let first=await spatialFeed({db,digest:key,spaceId,mapId,params});
   pending--;admitting=false;
   if(signal.aborted)return;
   if(active>=maxStreams)fail(503,'BUSY');
   if((byToken.get(key)??0)>=maxPerToken)fail(429,'RATE_LIMITED');
   if(actor!==undefined&&(byActor.get(actor)??0)>=maxPerActor)fail(429,'RATE_LIMITED');
   active++;byToken.set(key,(byToken.get(key)??0)+1);if(actor!==undefined)byActor.set(actor,(byActor.get(actor)??0)+1);acquired=true;closeMetric=metrics?.streamOpened();
   timer=setTimeout(()=>{cancel();if(res.headersSent)res.end();else res.destroy()},lifetimeMs);
   while(!signal.aborted){
    let page=first;first=undefined;
    if(!page){
     if(requestGuard)await requestGuard.actor(key,'read');
     if(signal.aborted)break;
     page=await spatialFeed({db,digest:key,spaceId,mapId,params});
    }
    if(signal.aborted)break;
    if(!res.headersSent){
     res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-store, no-transform','x-content-type-options':'nosniff','x-accel-buffering':'no','connection':'close'});
     res.flushHeaders();
    }
    if(page.status==='reset'||page.events.length){
     if(!send('feed',page))break;
     if(page.status==='reset')break;
    }else if(!res.write(': heartbeat\n\n')){res.destroy();cancel();break}
    params=new URLSearchParams({generation:page.generation,cursor:page.cursor,limit:params.get('limit')??'50'});
    await sleep(pollMs,undefined,{signal}).catch(e=>{if(e.name!=='AbortError')throw e});
   }
  }catch(e){
   if(!signal.aborted&&!res.destroyed&&!res.writableEnded){
    const status=e instanceof IngestionError?e.status:503,code=e instanceof IngestionError?e.code:'UNAVAILABLE';
    if(!res.headersSent)errorResponse(res,status,code);
    else{metrics?.streamTerminal(code);send('terminal',{code});}
   }
  }finally{
   if(admitting)pending--;
   clearTimeout(timer);closeMetric?.();res.removeListener('close',cancel);
   if(!res.destroyed&&!res.writableEnded)res.end();
   if(acquired){
    active--;const n=byToken.get(key)-1;if(n)byToken.set(key,n);else byToken.delete(key);
    if(actor!==undefined){const m=byActor.get(actor)-1;if(m)byActor.set(actor,m);else byActor.delete(actor)}
   }
  }
 }
 return Object.freeze({
  tryHandle(req,res){const match=route.exec(req.url??'');if(!match)return false;void handle(req,res,match);return true}
 });
}
