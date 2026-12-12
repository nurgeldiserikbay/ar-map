import {createServer} from 'node:http';
import {IngestionError,parseStrictJson} from './ingestion.mjs';
import {createPeerLimiter,clientAddress} from './request-limits.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const respond=(res,status,body)=>{
 const data=Buffer.from(JSON.stringify(body));
 res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':data.length,'cache-control':'no-store','x-content-type-options':'nosniff','connection':'close'});
 res.end(data);
};
const MAX=9216;
async function readAssertion(req){
 if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type']??'')||req.headers['content-encoding']&&req.headers['content-encoding']!=='identity')fail(415,'CONTENT_TYPE');
 const length=req.headers['content-length'];
 if(length!==undefined&&(!/^\d{1,8}$/.test(length)||Number(length)>MAX))fail(413,'BODY_SIZE');
 const chunks=[];let n=0;
 const timer=setTimeout(()=>req.destroy(),5000);
 try{for await(const chunk of req){n+=chunk.length;if(n>MAX){req.destroy();fail(413,'BODY_SIZE')}chunks.push(chunk)}}finally{clearTimeout(timer)}
 const value=parseStrictJson(Buffer.concat(chunks,n));
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==1||typeof value.assertion!=='string'||value.assertion.length>8192)fail(400,'REQUEST');
 return value.assertion;
}
export function createIdentityServer({exchange,peerLimiter=createPeerLimiter({limit:60}),maxConcurrent=8,metrics=undefined,readiness=undefined,trustedProxies=new Set()}){
 if(typeof exchange!=='function'||!Number.isInteger(maxConcurrent)||maxConcurrent<1||maxConcurrent>64)throw Error('INVALID_IDENTITY_CONFIG');
 let active=0;
 const server=createServer(async(req,res)=>{
  metrics?.request(req,res);
  if(active>=maxConcurrent){respond(res,503,{code:'BUSY'});return}
  active++;let handled=false,closed=false,released=false;
  const release=()=>{if(handled&&closed&&!released){released=true;active--}};
  const done=()=>{closed=true;release()};res.once('finish',done);res.once('close',done);
  try{
   if(!peerLimiter.admit(clientAddress(req,trustedProxies)))fail(429,'RATE_LIMITED');
   if(req.url==='/readyz'&&req.method==='GET'){const ok=readiness?await readiness.check():false;respond(res,ok?200:503,{status:ok?'ready':'unready'});return}
   if(req.url==='/healthz'&&req.method==='GET'){respond(res,200,{status:'ok'});return}
   if(req.url!=='/v1/session/exchange')fail(404,'NOT_FOUND');
   if(req.method!=='POST')fail(405,'METHOD');
   // Intended for trusted game backends, not direct browser requests.
   if(req.headers.origin!==undefined)fail(403,'ORIGIN_DENIED');
   const assertion=await readAssertion(req);
   if(req.destroyed&&!req.complete)return;
   const result=await exchange(assertion);
   if(!res.destroyed)respond(res,201,result);
  }catch(e){
   if(!res.destroyed&&!res.headersSent){
    if(e instanceof IngestionError&&e.code==='RATE_LIMITED')res.setHeader('retry-after','60');
    respond(res,e instanceof IngestionError?e.status:500,{code:e instanceof IngestionError?e.code:'INTERNAL'});
   }
  }finally{handled=true;if(res.destroyed||res.writableFinished)closed=true;release()}
 });
 server.headersTimeout=5000;server.requestTimeout=10000;server.keepAliveTimeout=1000;server.maxHeadersCount=24;server.maxConnections=128;server.maxRequestsPerSocket=1;server.setTimeout(10000,s=>s.destroy());
 return server;
}
