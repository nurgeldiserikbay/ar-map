import test from 'node:test';
import assert from 'node:assert/strict';
import {administerSpace} from './spaces.mjs';
import {createMapServer} from './http.mjs';
test('space create uses server generated id and forbids public street',async()=>{
 const r={db:{query:async(sql,p)=>{assert.match(sql,/create_space/);assert.equal(p[2],'home')}},digest:'a'.repeat(64),action:'create'};
 assert.match((await administerSpace({...r,bytes:Buffer.from('{"scope":"home"}')})).spaceId,/^[a-f0-9-]{36}$/);
 await assert.rejects(administerSpace({...r,bytes:Buffer.from('{"scope":"street"}')}),{code:'REQUEST'});
});
test('HTTP management rejects owner escalation and uses scoped routes',async t=>{
 const server=createMapServer({db:{query:async(sql,p)=>{assert.match(sql,/set_space_member/);assert.equal(p[1],'s');assert.equal(p[2],'a')}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const url='http://127.0.0.1:'+server.address().port+'/v1/spaces/s/members/a';
 const put=role=>fetch(url,{method:'PUT',headers:{authorization:'Bearer '+'x'.repeat(43),'content-type':'application/json'},body:JSON.stringify({role})});
 assert.equal((await put('owner')).status,400);assert.equal((await put('reader')).status,200);
});
