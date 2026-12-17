// Real API process acceptance against the fresh disposable preview DB only.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const entry=fileURLToPath(new URL('../../src/main.mjs',import.meta.url));
async function freePort(){
 const s=createServer();await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve)});
 const port=s.address().port;await new Promise(r=>s.close(r));return port;
}
async function startProcess(databaseUrl,enabled,signedPolicy){
 const port=await freePort();
 const env={PATH:process.env.PATH,HOME:process.env.HOME,DATABASE_URL:databaseUrl,HOST:'127.0.0.1',PORT:String(port),...(enabled===undefined?{}:{MAP_STUDIO_ENABLED:enabled}),...(signedPolicy===undefined?{}:{MAP_FORBID_DIRECT_ISSUANCE:signedPolicy})};
 const child=spawn(process.execPath,[entry],{env,stdio:['ignore','pipe','pipe']});
 const exit=once(child,'exit');exit.catch(()=>{});
 let out='',err='';
 child.stdout.on('data',b=>{out=(out+b.toString()).slice(-2048)});
 child.stderr.on('data',b=>{err=(err+b.toString()).slice(-2048)});
 const origin='http://127.0.0.1:'+port;
 async function stop(){
  if(child.exitCode!==null||child.signalCode!==null)return;
  child.kill('SIGTERM');
  const timer=setTimeout(()=>child.kill('SIGKILL'),14000);timer.unref();
  try{await exit}finally{clearTimeout(timer)}
 }
 return {origin,exit,stop,child,output:()=>({out,err})};
}
export async function checkStudioProcess({databaseUrl,space,map,token,enabled,signedPolicy='1',expectedStartup=true,expectedStatus=404}){
 assert.equal(process.env.AR_MAP_LOCAL_PREVIEW,'1');
 const p=await startProcess(databaseUrl,enabled,signedPolicy);
 try{
  if(!expectedStartup){
   const timer=setTimeout(()=>p.child.kill('SIGKILL'),10000);timer.unref();
   try{const [code]=await p.exit;assert.equal(code,1);assert.match(p.output().err,/AR_MAP_START_FAILED/);assert.doesNotMatch(p.output().out,/AR_MAP_LISTENING/)}finally{clearTimeout(timer)}
   return;
  }
  // Wait for this process's own startup marker, not another listener.
  for(let i=0;i<100&&!p.output().out.includes('AR_MAP_LISTENING');i++){
   assert.equal(p.child.exitCode,null,'API exited before startup');
   await new Promise(r=>setTimeout(r,100));
  }
  assert.match(p.output().out,/AR_MAP_LISTENING/);
  const headers={authorization:'Bearer '+token};
  const get=path=>fetch(p.origin+path,{headers,signal:AbortSignal.timeout(5000)});
  assert.equal((await get('/readyz')).status,200);
  assert.equal((await get('/healthz')).status,200);
  const root='/v1/spaces/'+space+'/maps/'+map;
  const r=await get(root+'/studio/tasks');assert.equal(r.status,expectedStatus);
  if(expectedStatus===200)assert.ok(Array.isArray((await r.json()).tasks));
  // The existing game route must still respond even when no map is published.
  const head=await get(root+'/head');assert.equal(head.status,404);
 }finally{await p.stop()}
}
