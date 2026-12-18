// Disposable CI only: signed identity exchange + actual TLS-backed Compose API.
import assert from 'node:assert/strict';
import {createHash,randomUUID,sign} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
import {MAX_STUDIO_MANIFEST_BYTES,MAX_STUDIO_UPLOAD_BYTES} from '../../server/studio/upload.mjs';
import {createGatewayTransport} from './studio-gateway-transport.mjs';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.AR_MAP_ENV,'staging');
assert.equal(process.env.API_LOOPBACK_PORT,'18080');
assert.equal(process.env.IDENTITY_LOOPBACK_PORT,'18081');
assert.ok(process.argv.length===4||process.argv.length===5);
const gateway=process.argv.length===5;
const api=gateway?'https://api.armap.test:18443':'http://127.0.0.1:18080';
const identity=gateway?'https://identity.armap.test:18444':'http://127.0.0.1:18081';
const paddedJson=(x,max)=>{const b=Buffer.from(JSON.stringify(x));assert.ok(b.length<=max);const result=Buffer.alloc(max,32);b.copy(result);return result};
const hash=b=>createHash('sha256').update(b).digest('hex');
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
let stage='identity', statusMismatch='';
try{
 const key=await readFile(process.argv[2]);
 const request=gateway?await createGatewayTransport(process.argv[4]):fetch;
 const assertion=(project,actor)=>{
  const now=Math.floor(Date.now()/1000),head=encode({alg:'EdDSA',typ:'ar-map+jwt',kid:'ci'});
  const payload=encode({iss:'game',aud:'ar-map-session-v1',project,sub:actor,jti:randomUUID(),iat:now,exp:now+60});
  return head+'.'+payload+'.'+sign(null,Buffer.from(head+'.'+payload),key).toString('base64url');
 };
 const exchangeOptions=a=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({assertion:a}),signal:AbortSignal.timeout(10000)});
 const exchange=async(a,status)=>{if(gateway)await sleep(1100);const r=await request(identity+'/v1/session/exchange',exchangeOptions(a));if(r.status!==status)statusMismatch=`expected=${status} actual=${r.status}`;assert.equal(r.status,status,'identity');return r};
 const ownerAssertion=assertion('studio-ci','owner');
 if(gateway){
  // A valid assertion is insufficient without the private ingress's client certificate.
  // Use the same assertion subsequently with mTLS to prove the rejection did not consume it.
  stage='mtls-required';
  try{const rejected=await request(identity+'/v1/session/exchange',exchangeOptions(ownerAssertion),false);assert.ok([400,496].includes(rejected.status));}
  catch(e){assert.ok(['ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED','ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE','ERR_SSL_TLSV1_ALERT_ACCESS_DENIED'].includes(e.code));}
  stage='identity';
 }
 const owner=(await (await exchange(ownerAssertion,201)).json()).token;
 await exchange(ownerAssertion,401);
 const worker=(await (await exchange(assertion('studio-ci','worker'),201)).json()).token;
 const reviewer=(await (await exchange(assertion('studio-ci','reviewer'),201)).json()).token;
 const outsider=(await (await exchange(assertion('studio-ci-other','owner'),201)).json()).token;
 const call=async(token,path,status,method='GET',data,type='application/json')=>{
  if(gateway)await sleep(120); // stay below the edge's 10 req/s budget; no retries
  const r=await request(api+path,{method,headers:{authorization:'Bearer '+token,...(data===undefined?{}:{'content-type':type})},body:data===undefined?undefined:type==='application/json'?JSON.stringify(data):data,signal:AbortSignal.timeout(10000)});
  if(r.status!==status)statusMismatch=`expected=${status} actual=${r.status}`;
  assert.equal(r.status,status,method+' '+path);return r;
 };
 stage='space';
 const {spaceId}=await (await call(owner,'/v1/spaces',201,'POST',{scope:'home'})).json();
 const space='/v1/spaces/'+spaceId;
 const {mapId,frameId}=await (await call(owner,space+'/maps',201,'POST',{})).json();
 await call(owner,space+'/members/worker',200,'PUT',{role:'contributor'});
 await call(owner,space+'/members/reviewer',200,'PUT',{role:'reviewer'});
 const root=space+'/maps/'+mapId,task=root+'/studio/tasks',taskId=gateway?'ci-capture-gateway':'ci-capture';
 stage='assignment';
 await call(outsider,root+'/studio/workers',403);
 const list=await (await call(owner,root+'/studio/workers',200)).json();assert.equal(list.workers.length,3);
 await call(owner,task,201,'POST',{taskId,assigneeId:'worker',frameId,baseRevision:null,generation:0});
 const mine=await (await call(worker,task,200)).json();assert.equal(mine.tasks[0].taskId,taskId);
 stage='capture';
 const draft={schema:1,spaceId,mapId,frameId,baseRevision:null,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:[{id:'p',position:[1,2,3],descriptor:null,observations:1}]};
 // Boundary regression: a valid map with JSON whitespace fills the exact wire limit.
 const body=gateway?paddedJson(draft,MAX_MAP_BYTES):Buffer.from(JSON.stringify(draft)),digest=hash(body);
 const manifest={schema:1,captureId:taskId,taskId,spaceId,mapId,frameId,baseRevision:null,generation:0,mapSha256:digest,platform:'web',provider:'marker',buildId:'fabricated-ci',durationMs:1000,quality:{frames:1,trackingFrames:0,landmarks:1,coverage:null,positionSigmaM:null,calibrated:false}};
 const m=gateway?paddedJson(manifest,MAX_STUDIO_MANIFEST_BYTES):Buffer.from(JSON.stringify(manifest)),h=Buffer.alloc(4);h.writeUInt32BE(m.length);
 const framed=Buffer.concat([h,m,body]),capture=task+'/'+taskId+'/capture';
 if(gateway)assert.equal(framed.length,MAX_STUDIO_UPLOAD_BYTES);
 await call(outsider,capture,403,'POST',framed,'application/octet-stream');
 const receipt=await (await call(worker,capture,202,'POST',framed,'application/octet-stream')).json();
 assert.equal(receipt.qualityVerified,false);assert.equal(receipt.replayed,false);
 const replay=await (await call(worker,capture,200,'POST',framed,'application/octet-stream')).json();
 assert.equal(replay.candidateId,receipt.candidateId);assert.equal(replay.replayed,true);
 stage='review';
 const candidateId=receipt.candidateId,inspect=root+'/studio/review-queue/'+candidateId;
 await call(worker,inspect+'/quality',403);
 await call(outsider,inspect+'/payload',403);
 const payload=await call(reviewer,inspect+'/payload',200);assert.equal(hash(Buffer.from(await payload.arrayBuffer())),digest);
 const quality=await (await call(reviewer,inspect+'/quality',200)).json();
 assert.equal(quality.qualityVerified,false);assert.equal(quality.serverComputed.landmarks,1);
 await call(worker,root+'/review',403,'POST',{candidateId,accept:true});
 await call(reviewer,root+'/review',200,'POST',{candidateId,accept:true});
 stage='publish';
 // Existing map contract permits reviewer/owner publication after independent review.
 // Confirm that contributor and cross-project sessions cannot publish; exercise owner publication.
 const publication={candidateId,expectedRevision:null,expectedGeneration:0};
 await call(worker,root+'/publish',403,'POST',publication);
 await call(outsider,root+'/publish',403,'POST',publication);
 const published=await (await call(owner,root+'/publish',200,'POST',publication)).json();
 assert.equal(published.generation,'1');
 await call(owner,root+'/publish',409,'POST',publication);
 stage='published-head';
 const head=await call(worker,root+'/head',200);assert.equal(hash(Buffer.from(await head.arrayBuffer())),digest);
 assert.equal(head.headers.get('x-map-revision'),published.revisionId);
 assert.equal(head.headers.get('x-map-generation'),'1');
 await call(outsider,root+'/head',403);
 stage='revocation';
 await call(worker,'/v1/session',204,'DELETE');
 await call(worker,task,403);
 // Only nonsecret fixture IDs and digest survive for post-disable DB verification.
 await import('node:fs/promises').then(f=>f.writeFile(process.argv[3],JSON.stringify({spaceId,mapId,digest}),{mode:0o600,flag:'wx'}));
 console.log(gateway?'STUDIO_SIGNED_GATEWAY_MAX_FRAME_LIFECYCLE_OK':'STUDIO_SIGNED_COMPOSE_LIFECYCLE_OK');
}catch{console.error('STUDIO_SIGNED_COMPOSE_LIFECYCLE_FAILED: '+stage+(statusMismatch?' '+statusMismatch:''));process.exitCode=1}
