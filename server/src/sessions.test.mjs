import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {issueVerifiedSession,revokeOwnSession} from './sessions.mjs';
import {createMapServer} from './http.mjs';
test('issues random secret, stores only digest and trusted identity',async()=>{
 let args;const db={query:async(sql,p)=>{assert.match(sql,/issue_session/);args=p;return {rows:[{expires_at:'2026-12-11T10:00:00Z'}]}}};
 const result=await issueVerifiedSession({db,principal:{projectId:'p',actorId:'a'}});
 assert.equal(Buffer.from(result.token,'base64url').length,32);
 assert.equal(args[3],createHash('sha256').update(result.token).digest('hex'));assert.equal(args[0],'p');assert.equal(args[1],'a');
 assert.equal(args.includes(result.token),false);
});
test('self revoke hashes token and hides DB errors',async()=>{
 const token='x'.repeat(43);
 await revokeOwnSession({db:{query:async(sql,p)=>{assert.match(sql,/revoke_session/);assert.equal(p[0],createHash('sha256').update(token).digest('hex'))}},token});
 await assert.rejects(revokeOwnSession({db:{query:async()=>{throw Error('secret')}},token}),{code:'UNAVAILABLE'});
});
test('HTTP logout, no public token issuance',async t=>{
 const server=createMapServer({db:{query:async(sql)=>assert.match(sql,/revoke_session/)}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const u='http://127.0.0.1:'+server.address().port;
 assert.equal((await fetch(u+'/v1/session',{method:'DELETE'})).status,401);
 assert.equal((await fetch(u+'/v1/session',{method:'DELETE',headers:{authorization:'Bearer '+'x'.repeat(43)}})).status,204);
 assert.equal((await fetch(u+'/v1/session',{method:'POST'})).status,404);
});
