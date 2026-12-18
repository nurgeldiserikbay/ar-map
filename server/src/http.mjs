import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {submitMap,IngestionError} from './ingestion.mjs';
import {submitAnchor,getAnchor} from './anchors.mjs';
import {createSpatialStreamHandler} from './spatial-stream.mjs';
import {spatialFeed} from './spatial-feed.mjs';
import {listAnchors,mutateAnchor} from './anchor-lifecycle.mjs';
import {revokeOwnSession} from './sessions.mjs';
import {administerSpace} from './spaces.mjs';
import {submitMerge,getMergeEvidence} from './map-merge.mjs';
import {manageMap} from './management.mjs';
import {loadPublishedBlob} from './published-blob.mjs';
import {MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
import {clientAddress} from './request-limits.mjs';
import {createCors} from './cors.mjs';
import {loadPublishedMetadata} from './published-blob.mjs';
const fail=(status,code)=>{throw new IngestionError(status,code)};
const digest=x=>createHash('sha256').update(x).digest('hex');
const tokenOf=x=>typeof x==='string'&&/^Bearer [A-Za-z0-9_-]{43,128}$/.test(x)?x.slice(7):null;
const json=(res,status,value)=>{const b=Buffer.from(JSON.stringify(value));res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':b.length,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(b)};
async function bodyOf(req,deadlineMs,maxBytes=MAX_MAP_BYTES,binary=false){
 const length=req.headers['content-length'];
 if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>maxBytes))fail(413,'BODY_SIZE');
 if(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity')fail(415,'ENCODING');
 if(!(binary?/^application\/octet-stream$/i:/^application\/json(?:;\s*charset=utf-8)?$/i).test(req.headers['content-type']??''))fail(415,'CONTENT_TYPE');
 const chunks=[];let total=0;
 // Destroy stalled requests rather than leaving sockets occupied indefinitely.
 const timer=setTimeout(()=>req.destroy(),deadlineMs);
 try{for await(const chunk of req){total+=chunk.length;if(total>maxBytes){req.destroy();fail(413,'BODY_SIZE')}chunks.push(chunk)}}
 finally{clearTimeout(timer)}
 return Buffer.concat(chunks,total);
}
export function createMapServer({db,blobCache=undefined,requestGuard=undefined,streamOptions=undefined,metrics=undefined,readiness=undefined,maxConcurrent=16,maxUploads=4,bodyTimeoutMs=10000,trustedProxies=new Set(),corsOrigins=new Set(),studioSubmit=undefined,studioTasks=undefined,studioReview=undefined}){
 if(!db||typeof db.query!=='function')throw new TypeError('db adapter required');
 // Deliberately not wired in main.mjs: activation requires DB migration and grants.
 if(studioReview!==undefined&&(typeof studioReview!=='function'||typeof requestGuard?.actor!=='function'||typeof requestGuard?.peer!=='function'))throw new TypeError('studio requires guarded review adapter');
 if(studioTasks!==undefined&&(typeof studioTasks!=='function'||typeof requestGuard?.actor!=='function'||typeof requestGuard?.peer!=='function'))throw new TypeError('studio requires guarded task adapter');
 if(studioSubmit!==undefined&&(typeof studioSubmit!=='function'||typeof requestGuard?.actor!=='function'||typeof requestGuard?.peer!=='function'))throw new TypeError('studio requires guarded submit adapter');
 if(!Number.isInteger(maxUploads)||maxUploads<1||maxUploads>maxConcurrent)throw new TypeError('invalid upload limit');
 // Map drafts are up to MAX_MAP_BYTES each and are held as bytes, decoded text and
 // parsed objects at once. Bound concurrent large bodies separately so uploads can
 // neither exhaust process memory nor starve small reads of request slots.
 let uploads=0;
 async function upload(work){
  if(uploads>=maxUploads)fail(503,'BUSY');
  uploads++;try{return await work()}finally{uploads--}
 }
 const peerOf=req=>clientAddress(req,trustedProxies),cors=createCors(corsOrigins);
 const streams=createSpatialStreamHandler({db,requestGuard,...streamOptions,metrics,peerOf});
 let active=0;
 const server=createServer(async(req,res)=>{
  metrics?.request(req,res);
  res.setHeader('cache-control','no-store');
  res.setHeader('x-content-type-options','nosniff');
  // Preflight requests must pass the same peer and concurrency admission as ordinary HTTP.
  if(req.method!=='OPTIONS')cors.apply(req,res);
  // OPTIONS must use ordinary HTTP admission and CORS, including the SSE route.
  if(req.method!=='OPTIONS'&&streams.tryHandle(req,res))return;
  if(active>=maxConcurrent){res.setHeader('connection','close');json(res,503,{code:'BUSY'});return}
  active++;
  let handlerDone=false,responseDone=false,released=false;
  const release=()=>{if(handlerDone&&responseDone&&!released){released=true;active--}};
  const finished=()=>{responseDone=true;release()};
  res.once('finish',finished);res.once('close',finished);
  try{
   requestGuard?.peer(peerOf(req));
   if(req.method==='OPTIONS'&&cors.apply(req,res))return;
   if(req.url==='/readyz'&&req.method==='GET'){const ok=readiness?await readiness.check():false;json(res,ok?200:503,{status:ok?'ready':'unready'});return}
   if(req.url==='/healthz'&&req.method==='GET'){json(res,200,{status:'ok'});return}
   if(req.url==='/v1/session'&&req.method==='DELETE'){
    const token=tokenOf(req.headers.authorization);if(!token)fail(401,'AUTH_REQUIRED');
    await revokeOwnSession({db,token});res.writeHead(204);res.end();return;
   }
   const admin=/^\/v1\/spaces(?:\/([A-Za-z0-9_-]{1,80})(?:\/(maps|members)(?:\/([A-Za-z0-9_-]{1,80}))?)?)?$/.exec(req.url??'');
   if(admin){
    const [,spaceId,resource,targetId]=admin;
    let action;
    if(!spaceId&&req.method==='POST')action='create';
    if(spaceId&&!resource&&req.method==='DELETE')action='revoke';
    if(resource==='maps'&&!targetId&&req.method==='POST')action='map';
    if(resource==='members'&&targetId&&req.method==='PUT')action='member';
    if(resource==='members'&&targetId&&req.method==='DELETE')action='remove';
    if(!action)fail(405,'METHOD');
    const token=tokenOf(req.headers.authorization);if(!token)fail(401,'AUTH_REQUIRED');
    if(requestGuard)await requestGuard.actor(digest(token),'write');
    const bytes=req.method==='DELETE'?undefined:await bodyOf(req,bodyTimeoutMs,4096);
    json(res,['create','map'].includes(action)?201:200,await administerSpace({db,digest:digest(token),action,spaceId,targetId,bytes}));return;
   }
   const reviewRoute=/^\/v1\/spaces\/([A-Za-z0-9_-]{1,80})\/maps\/([A-Za-z0-9_-]{1,80})\/studio\/review-queue\/([A-Za-z0-9_-]{1,80})\/(payload|quality)$/.exec(req.url??'');
   if(reviewRoute){
    if(!studioReview)fail(404,'NOT_FOUND');
    if(req.method!=='GET')fail(405,'METHOD');
    const [,spaceId,mapId,candidateId,kind]=reviewRoute;
    const token=tokenOf(req.headers.authorization);if(!token)fail(401,'AUTH_REQUIRED');
    await requestGuard.actor(digest(token),'read');
    const r=await studioReview({db,digest:digest(token),spaceId,mapId,candidateId,kind});
    if(kind==='quality'){json(res,200,r);return;}
    res.writeHead(200,{'content-type':'application/json; charset=utf-8','content-length':r.body.length,'x-map-sha256':r.digest,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(r.body);return;
   }
   const workersRoute=/^\/v1\/spaces\/([A-Za-z0-9_-]{1,80})\/maps\/([A-Za-z0-9_-]{1,80})\/studio\/workers(?:\?after=([A-Za-z0-9_-]{1,80}))?$/.exec(req.url??'');
   if(workersRoute){
    if(!studioTasks)fail(404,'NOT_FOUND');
    if(req.method!=='GET')fail(405,'METHOD');
    const [,spaceId,mapId,after]=workersRoute;
    const token=tokenOf(req.headers.authorization);if(!token)fail(401,'AUTH_REQUIRED');
    await requestGuard.actor(digest(token),'read');
    json(res,200,await studioTasks({db,digest:digest(token),spaceId,mapId,action:'workers',after:after??null}));return;
   }
   const taskRoute=/^\/v1\/spaces\/([A-Za-z0-9_-]{1,80})\/maps\/([A-Za-z0-9_-]{1,80})\/studio\/(tasks(?:\/([A-Za-z0-9_-]{1,80}))?|review-queue|assignments|revisions)$/.exec(req.url??'');
   if(taskRoute){
    if(!studioTasks)fail(404,'NOT_FOUND');
    const [,spaceId,mapId,resource,taskId]=taskRoute;
    let action;
    if(resource==='tasks'&&req.method==='GET')action='mine';
    if(resource==='tasks'&&req.method==='POST')action='assign';
    if(taskId&&req.method==='DELETE')action='cancel';
    if(resource==='review-queue'&&req.method==='GET')action='review';
    if(resource==='assignments'&&req.method==='GET')action='owner';
    if(resource==='revisions'&&req.method==='GET')action='history';
    if(!action)fail(405,'METHOD');
    const token=tokenOf(req.headers.authorization);if(!token)fail(401,'AUTH_REQUIRED');
    await requestGuard.actor(digest(token),req.method==='GET'?'read':'write');
    const bytes=action==='assign'?await bodyOf(req,bodyTimeoutMs,4096):undefined;
    json(res,action==='assign'?201:200,await studioTasks({db,digest:digest(token),spaceId,mapId,action,taskId,bytes}));return;
   }
   const studio=/^\/v1\/spaces\/([A-Za-z0-9_-]{1,80})\/maps\/([A-Za-z0-9_-]{1,80})\/studio\/tasks\/([A-Za-z0-9_-]{1,80})\/capture$/.exec(req.url??'');
   if(studio){
    if(!studioSubmit)fail(404,'NOT_FOUND');
    if(req.method!=='POST')fail(405,'METHOD');
    const [,spaceId,mapId,taskId]=studio;
    const authorization=req.headers.authorization,token=tokenOf(authorization);
    if(!token)fail(401,'AUTH_REQUIRED');
    await requestGuard.actor(digest(token),'upload');
    const result=await upload(async()=>studioSubmit({db,authorization,spaceId,mapId,taskId,bytes:await bodyOf(req,bodyTimeoutMs,4+8192+MAX_MAP_BYTES,true)}));
    json(res,result.replayed?200:202,result);return;
   }
   const route=/^\/v1\/spaces\/([A-Za-z0-9_-]{1,80})\/maps\/([A-Za-z0-9_-]{1,80})\/(drafts|head|review|publish|rollback|anchors|changes|merges)(?:\/([A-Za-z0-9_-]{1,80}))?(?:\?([^#]{0,256}))?$/.exec(req.url??'');
   if(!route)fail(404,'NOT_FOUND');
   const [,spaceId,mapId,action,anchorId,queryString]=route;
   if(queryString!==undefined&&(!['anchors','changes'].includes(action)||anchorId||req.method!=='GET'))fail(400,'REQUEST');
   if(anchorId&&!['anchors','merges'].includes(action))fail(404,'NOT_FOUND');
   const authorization=req.headers.authorization,token=tokenOf(authorization);
   if(!token)fail(401,'AUTH_REQUIRED');
   if(requestGuard)await requestGuard.actor(digest(token),req.method==='GET'?'read':['drafts','merges'].includes(action)?'upload':'write');
   if(action==='changes'&&req.method==='GET'&&!anchorId){
    json(res,200,await spatialFeed({db,digest:digest(token),spaceId,mapId,params:new URLSearchParams(queryString??'')}));return;
   }
   if(action==='anchors'&&req.method==='GET'&&!anchorId){
    const params=new URLSearchParams(queryString??'');
    for(const k of params.keys())if(!['cursor','limit'].includes(k)||params.getAll(k).length!==1)fail(400,'REQUEST');
    const cursor=params.get('cursor'),rawLimit=params.get('limit');
    if(rawLimit!==null&&!/^\d{1,3}$/.test(rawLimit))fail(400,'REQUEST');
    json(res,200,await listAnchors({db,digest:digest(token),spaceId,mapId,cursor,limit:rawLimit===null?50:Number(rawLimit)}));return;
   }
   if(action==='anchors'&&anchorId&&['PATCH','DELETE'].includes(req.method)){
    const bytes=await bodyOf(req,bodyTimeoutMs,4096);
    json(res,200,await mutateAnchor({db,digest:digest(token),spaceId,mapId,anchorId,bytes,deleted:req.method==='DELETE'}));return;
   }
   if(action==='anchors'&&req.method==='POST'&&!anchorId){
    const bytes=await bodyOf(req,bodyTimeoutMs,4096);
    const result=await submitAnchor({db,digest:digest(token),spaceId,mapId,bytes,idempotencyKey:req.headers['idempotency-key']});
    json(res,result.replayed?200:201,result);return;
   }
   if(action==='anchors'&&req.method==='GET'&&anchorId){json(res,200,await getAnchor({db,digest:digest(token),spaceId,mapId,anchorId}));return;}
   if(action==='merges'&&req.method==='POST'&&!anchorId){
    const bytes=await bodyOf(req,bodyTimeoutMs,65536);
    const result=await submitMerge({db,digest:digest(token),spaceId,mapId,idempotencyKey:req.headers['idempotency-key'],bytes});
    json(res,result.replayed?200:202,result);return;
   }
   if(action==='merges'&&req.method==='GET'&&anchorId){json(res,200,await getMergeEvidence({db,digest:digest(token),spaceId,mapId,candidateId:anchorId}));return;}
   if(action==='drafts'&&req.method==='POST'){
    const gen=req.headers['x-map-generation'];
    if(typeof gen!=='string'||!/^\d{1,16}$/.test(gen)||!Number.isSafeInteger(Number(gen)))fail(400,'GENERATION');
    const result=await upload(async()=>submitMap({db,authorization,spaceId,mapId,idempotencyKey:req.headers['idempotency-key'],generation:Number(gen),bytes:await bodyOf(req,bodyTimeoutMs)}));
    json(res,result.replayed?200:202,result);return;
   }
   if(['review','publish','rollback'].includes(action)&&req.method==='POST'){
    const bytes=await bodyOf(req,bodyTimeoutMs,4096);
    json(res,200,await manageMap({db,digest:digest(token),spaceId,mapId,action,bytes}));return;
   }
   if(action==='head'&&req.method==='GET'){
    // Conditional read: a client holding the current revision gets 304 from a metadata
    // query instead of up to MAX_MAP_BYTES from the database.
    const inm=req.headers['if-none-match'];
    if(typeof inm==='string'&&/^"[0-9a-f]{64}"$/.test(inm)){
     const m=await loadPublishedMetadata({db,tokenDigest:digest(token),spaceId,mapId});
     if(inm==='"'+m.digest+'"'){res.writeHead(304,{'etag':inm,'x-map-revision':m.revision_id,'x-map-generation':m.generation,'x-map-sha256':m.digest,'cache-control':'no-store'});res.end();return}
    }
    const r=await loadPublishedBlob({db,cache:blobCache,tokenDigest:digest(token),spaceId,mapId}),b=r.body,generation=r.generation;
    res.writeHead(200,{'content-type':'application/json; charset=utf-8','content-length':b.length,'x-map-revision':r.revision_id,'x-map-generation':generation,'x-map-sha256':r.digest,'etag':'"'+r.digest+'"','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(b);return;
   }
   fail(405,'METHOD');
  }catch(e){
   // Unexpected failures: log a class/SQLSTATE only, never messages, parameters or tokens.
   if(!(e instanceof IngestionError))console.error('AR_MAP_INTERNAL',typeof e?.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(e.code)?e.code:e?.constructor?.name==='TypeError'?'TypeError':'Error');
   if(!res.destroyed&&!res.headersSent){res.setHeader('connection','close');if(e instanceof IngestionError&&e.code==='RATE_LIMITED')res.setHeader('retry-after','60');json(res,e instanceof IngestionError?e.status:500,e instanceof IngestionError?(e.reason?{code:e.code,reason:e.reason}:{code:e.code}):{code:'INTERNAL'})}}
  finally{handlerDone=true;if(res.destroyed||res.writableFinished)responseDone=true;release()}
 });
 server.headersTimeout=5000;server.requestTimeout=15000;server.keepAliveTimeout=2000;
 server.maxHeadersCount=32;server.maxConnections=256;server.maxRequestsPerSocket=100;server.setTimeout(15000,s=>s.destroy());
 return server;
}
