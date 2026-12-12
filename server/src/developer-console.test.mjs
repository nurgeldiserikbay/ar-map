import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {generateKeyPairSync} from 'node:crypto';
import {createDeveloperConsole} from '../developer-console/console.mjs';
const token='a'.repeat(43);
async function fixture(t,execute){
 const s=await createDeveloperConsole({execute,token});await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{s.closeAllConnections();s.close(r)}));return 'http://127.0.0.1:'+s.address().port;
}
test('local dashboard and control require exact origin and token',async t=>{
 let calls=0;const u=await fixture(t,async request=>{calls++;return {status:'applied',action:request.action}});
 const page=await fetch(u);assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.match(await page.text(),/Manage game projects/);
 const post=(body,headers={})=>fetch(u+'/api/control',{method:'POST',headers:{origin:u,authorization:'Bearer '+token,'content-type':'application/json',...headers},body});
 const data='{"action":"project-create","projectId":"game"}';
 for(const h of [{origin:'https://evil.invalid'},{authorization:'Bearer '+'b'.repeat(43)}])assert.equal((await post(data,h)).status,403);
 // Fetch can replace a caller-supplied Host header. Use raw HTTP to test DNS rebinding.
 const hostStatus=await new Promise((resolve,reject)=>{
  const req=request(u+'/api/control',{method:'POST',headers:{host:'attacker.invalid',origin:u,authorization:'Bearer '+token,'content-type':'application/json','content-length':Buffer.byteLength(data)}},res=>{res.resume();resolve(res.statusCode)});
  req.once('error',reject);req.end(data);
 });
 assert.equal(hostStatus,403);
 assert.equal((await post('{"action":"project-create","projectId":"game","projectId":"other"}')).status,400);
 assert.equal((await post('{"action":"project-revoke","projectId":"game"}')).status,400);
 assert.equal((await post(data)).status,200);assert.equal(calls,1);
});
test('public issuer config only, no private keys and no SQL dispatch',async t=>{
 const u=await fixture(t,()=>assert.fail('control dispatched'));
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const post=publicKeyPem=>fetch(u+'/api/issuer',{method:'POST',headers:{origin:u,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({projectId:'game',issuer:'backend',kid:'k',publicKeyPem})});
 const r=await post(publicKey.export({type:'spki',format:'pem'}));assert.equal(r.status,200);assert.equal((await r.json()).entry.projectId,'game');
 assert.equal((await post(privateKey.export({type:'pkcs8',format:'pem'}))).status,400);
});
