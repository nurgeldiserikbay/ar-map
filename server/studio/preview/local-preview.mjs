// Disposable loopback preview; launched only by start.sh against its fresh Docker DB.
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {createDbPool} from '../../src/postgres.mjs';
import {studioSignatures,verifyStudioRuntime} from '../runtime-preflight.mjs';
import {createReadiness} from '../../src/readiness.mjs';
import {createRequestGuard} from '../../src/request-limits.mjs';
import {createMapServer} from '../../src/http.mjs';
import {studioAdapters} from '../runtime.mjs';
import {checkStudioProcess} from './process-smoke.mjs';
const env=process.env;
assert.equal(env.AR_MAP_LOCAL_PREVIEW,'1');assert.equal(env.PGHOST,'127.0.0.1');assert.equal(env.PGDATABASE,'studio_preview');assert.equal(env.PGUSER,'studio_admin');assert.match(env.PGPASSWORD??'',/^[0-9a-f]{64}$/);assert.match(env.PGPORT??'',/^\d+$/);
const hash=x=>createHash('sha256').update(x).digest('hex');
const tokens=Object.fromEntries(['owner','worker','reviewer'].map(a=>[a,randomBytes(32).toString('base64url')]));
const pw=randomBytes(32).toString('hex'),project='preview',space='preview-space',map='preview-map',root='/v1/spaces/'+space+'/maps/'+map;
const admin=new pg.Client({connectionTimeoutMillis:5000,statement_timeout:15000});let pool,api,ui,readiness;
const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve)});
const close=s=>s?.listening?new Promise(r=>{s.closeAllConnections();s.close(r)}):Promise.resolve();
let stopping=false;
async function stop(){if(stopping)return;stopping=true;readiness?.stop();await Promise.all([close(api),close(ui)]);await pool?.end();await admin.end().catch(()=>{})}
process.once('SIGINT',()=>stop());process.once('SIGTERM',()=>stop());
try{
 await admin.connect();
 // A fresh preview DB must have no projects and no existing API login.
 assert.equal((await admin.query('SELECT count(*)::int AS n FROM ar_map.projects')).rows[0].n,0);
 await admin.query('BEGIN');
 await admin.query("CREATE ROLE studio_preview_api LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pw+"'");
 await admin.query('GRANT ar_map_api TO studio_preview_api');
 await admin.query('SELECT ar_map.control_create_project($1)',[project]);
 for(const [actor,token] of Object.entries(tokens)){
  await admin.query('SELECT ar_map.control_set_actor($1,$2,false,true,true)',[project,actor]);
  await admin.query('SELECT ar_map.issue_session($1,$2,$3,$4,900)',[project,actor,'preview-'+actor,hash(token)]);
 }
 await admin.query("SELECT ar_map.create_space($1,$2,'home')",[hash(tokens.owner),space]);
 await admin.query("SELECT ar_map.create_empty_map($1,$2,$3,'frame')",[hash(tokens.owner),space,map]);
 await admin.query("SELECT ar_map.set_space_member($1,$2,'worker','contributor')",[hash(tokens.owner),space]);
 await admin.query("SELECT ar_map.set_space_member($1,$2,'reviewer','reviewer')",[hash(tokens.owner),space]);
 await admin.query('COMMIT');
 // Exercise the exact operator scripts against the disposable tracked migration.
 const install=await readFile(new URL('../../deploy/install-studio-policy.sql',import.meta.url),'utf8');
 const disable=await readFile(new URL('../../deploy/disable-studio-policy.sql',import.meta.url),'utf8');
 await assert.rejects(admin.query(install),/signed session policy required/);
 await admin.query('ROLLBACK');
 await admin.query(await readFile(new URL('../../deploy/install-signed-session-policy.sql',import.meta.url),'utf8'));
 pool=createDbPool('postgresql://studio_preview_api:'+pw+'@127.0.0.1:'+env.PGPORT+'/studio_preview');
 await assert.rejects(verifyStudioRuntime(pool),/STUDIO_RUNTIME_NOT_READY/);
 for(const sig of studioSignatures.slice(0,-1))await admin.query('GRANT EXECUTE ON FUNCTION '+sig+' TO ar_map_api');
 await assert.rejects(verifyStudioRuntime(pool),/STUDIO_RUNTIME_NOT_READY/);
 // Excess rights must block install atomically, rather than silently remove them.
 await admin.query('GRANT EXECUTE ON FUNCTION '+studioSignatures[0]+' TO ar_map_control');
 await assert.rejects(admin.query(install),/unexpected Studio routine ACL/);
 await admin.query('ROLLBACK');
 assert.equal((await admin.query("SELECT has_function_privilege('ar_map_api',$1,'EXECUTE') AS allowed",[studioSignatures.at(-1)])).rows[0].allowed,false);
 await admin.query('REVOKE EXECUTE ON FUNCTION '+studioSignatures[0]+' FROM ar_map_control');
 await admin.query(install);await verifyStudioRuntime(pool);
 await admin.query(install);await verifyStudioRuntime(pool);
 await admin.query(disable);await assert.rejects(verifyStudioRuntime(pool),/STUDIO_RUNTIME_NOT_READY/);
 await admin.query(disable);await assert.rejects(verifyStudioRuntime(pool),/STUDIO_RUNTIME_NOT_READY/);
 await admin.query(install);await verifyStudioRuntime(pool);
 if(env.AR_MAP_PREVIEW_PROCESS==='1'){
  const cfg={databaseUrl:'postgresql://studio_preview_api:'+pw+'@127.0.0.1:'+env.PGPORT+'/studio_preview',space,map,token:tokens.owner};
  await checkStudioProcess({...cfg,enabled:undefined});
  await checkStudioProcess({...cfg,enabled:'0'});
  await checkStudioProcess({...cfg,enabled:'invalid',expectedStartup:false});
  await checkStudioProcess({...cfg,enabled:'1',signedPolicy:'0',expectedStartup:false});
  await checkStudioProcess({...cfg,enabled:'1',expectedStatus:200});
  await admin.query(disable);
  await checkStudioProcess({...cfg,enabled:'1',expectedStartup:false});
  await checkStudioProcess({...cfg,enabled:'0'});
  await admin.query(install);
  await checkStudioProcess({...cfg,enabled:'1',expectedStatus:200});
  console.log('STUDIO_PROCESS_ACCEPTANCE_OK');
  await stop();
 }else{
 await admin.end();
 console.log('STUDIO_OPERATOR_POLICY_OK');
 const studio=await studioAdapters({db:pool,enabled:'1',signedPolicy:'1'});
 console.log('STUDIO_RUNTIME_PREFLIGHT_OK');
 readiness=createReadiness({db:pool});assert.equal(await readiness.check(),true);
 const assets=new Map([['/','index.html'],['/index.html','index.html'],['/style.css','style.css'],['/app.js','app.js'],['/landmark-view.mjs','landmark-view.mjs'],['/review-model.mjs','review-model.mjs'],['/history-model.mjs','history-model.mjs']]);
 ui=createServer(async(req,res)=>{
  const file=assets.get(req.url);
  if(req.method!=='GET'||!file){res.writeHead(404);res.end();return}
  try{const data=await readFile(new URL('../ui/'+file,import.meta.url));res.writeHead(200,{'content-type':file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'self'; connect-src http://127.0.0.1:*; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});res.end(data)}catch{res.writeHead(404);res.end()}
 });
 await listen(ui);const uiOrigin='http://127.0.0.1:'+ui.address().port;
 api=createMapServer({db:pool,readiness,requestGuard:createRequestGuard({db:pool}),corsOrigins:new Set([uiOrigin]),...studio});
 await listen(api);const origin='http://127.0.0.1:'+api.address().port;
 // Seed a clearly labeled fabricated fixture through actual HTTP; never a real device measurement.
 const request=async(actor,path,method,body,type='application/json')=>{
  const r=await fetch(origin+root+path,{method,headers:{authorization:'Bearer '+tokens[actor],'content-type':type},body,signal:AbortSignal.timeout(10000)});
  assert.ok(r.ok,'Preview seed failed: '+r.status);return r.json();
 };
 await request('owner','/studio/tasks','POST',JSON.stringify({taskId:'demo-task',assigneeId:'worker',frameId:'frame',baseRevision:null,generation:0}));
 const draft={schema:1,spaceId:space,mapId:map,frameId:'frame',baseRevision:null,convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:Array.from({length:40},(_,i)=>({id:'p'+i,position:[i%5,(i%3)*.3,Math.floor(i/5)*.4],descriptor:null,observations:1}))};
 const body=Buffer.from(JSON.stringify(draft)),manifest={schema:1,captureId:'demo-capture',taskId:'demo-task',spaceId:space,mapId:map,frameId:'frame',baseRevision:null,generation:0,mapSha256:hash(body),platform:'web',provider:'marker',buildId:'fabricated-preview-fixture',durationMs:1000,quality:{frames:1,trackingFrames:0,landmarks:40,coverage:null,positionSigmaM:null,calibrated:false}};
 const m=Buffer.from(JSON.stringify(manifest)),h=Buffer.alloc(4);h.writeUInt32BE(m.length);
 const receipt=await request('worker','/studio/tasks/demo-task/capture','POST',Buffer.concat([h,m,body]),'application/octet-stream');
 assert.equal(receipt.qualityVerified,false);
 if(env.AR_MAP_PREVIEW_BROWSER==='1'){
  const child=spawn('python3',[fileURLToPath(new URL('./browser-smoke.py',import.meta.url))],{stdio:['pipe','inherit','inherit'],timeout:120000,env:{PATH:env.PATH,HOME:env.HOME,...(env.PLAYWRIGHT_BROWSERS_PATH?{PLAYWRIGHT_BROWSERS_PATH:env.PLAYWRIGHT_BROWSERS_PATH}:{})}});
  await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error('BROWSER_FAILED')));child.stdin.on('error',reject);child.stdin.end(JSON.stringify({ui:uiOrigin,origin,space,map,tokens,candidate:receipt.candidateId}))});
  const published=await fetch(origin+root+'/head',{headers:{authorization:'Bearer '+tokens.owner},signal:AbortSignal.timeout(10000)});
  assert.equal(published.status,200);assert.equal(published.headers.get('x-map-generation'),'3');assert.equal(hash(Buffer.from(await published.arrayBuffer())),hash(body));
  console.log('STUDIO_BROWSER_PUBLISHED_DIGEST_OK');await stop();
 }else if(env.AR_MAP_PREVIEW_SMOKE==='1'){
  const candidate=receipt.candidateId,headers={authorization:'Bearer '+tokens.reviewer};
  const get=async(path,status,auth=headers)=>{const r=await fetch(origin+root+path,{headers:auth,signal:AbortSignal.timeout(10000)});assert.equal(r.status,status,path);return r};
  const directory=await get('/studio/workers',200,{authorization:'Bearer '+tokens.owner});assert.equal((await directory.json()).workers.length,3);
  await get('/studio/workers',403);
  const payload=await get('/studio/review-queue/'+candidate+'/payload',200);assert.equal(hash(Buffer.from(await payload.arrayBuffer())),hash(body));
  const quality=await get('/studio/review-queue/'+candidate+'/quality',200);const summary=await quality.json();assert.equal(summary.qualityVerified,false);assert.equal(summary.serverComputed.landmarks,40);assert.equal(summary.deviceReported.coverage,null);
  await get('/studio/review-queue/'+candidate+'/quality',403,{authorization:'Bearer '+tokens.worker});
  for(const asset of assets.keys()){const r=await fetch(uiOrigin+asset);assert.equal(r.status,200,asset);assert.equal(r.headers.get('cache-control'),'no-store');}
  await request('reviewer','/review','POST',JSON.stringify({candidateId:candidate,accept:true}));
  await request('owner','/publish','POST',JSON.stringify({candidateId:candidate,expectedRevision:null,expectedGeneration:0}));
  const head=await get('/head',200);assert.equal(hash(Buffer.from(await head.arrayBuffer())),hash(body));
  console.log('STUDIO_PREVIEW_SMOKE_OK');await stop();
 }else{
 console.log('STUDIO LOCAL PREVIEW — fabricated fixture only; tokens expire in 15 minutes; do not share.');
 console.log('UI: '+uiOrigin+'  API: '+origin+'  Space: '+space+'  Map: '+map);
 for(const [a,t] of Object.entries(tokens))console.log(a+' token: '+t);
 console.log('Refresh review queue with owner or reviewer token. Ctrl+C destroys the disposable DB.');
 }
 }
}catch{console.error('STUDIO_PREVIEW_FAILED');process.exitCode=1;await stop()}
