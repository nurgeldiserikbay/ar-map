import test from 'node:test';
import assert from 'node:assert/strict';
import {revisionHistory} from './ui/history-model.mjs';
const entry=(revisionId,parentRevision)=>({revisionId,parentRevision,publishedAt:'2026-12-18T00:00:00.000Z',mapSha256:'a'.repeat(64)});
const page={headRevision:'r2',generation:'5',revisions:[entry('r2','r1'),entry('r1',null)],truncated:false};
test('current lineage, empty map and bigint generation',()=>{
 assert.deepEqual(revisionHistory(page),page);
 const empty={headRevision:null,generation:'0',revisions:[],truncated:false};
 assert.deepEqual(revisionHistory(empty),empty);
 assert.equal(revisionHistory({...page,generation:'9223372036854775807'}).generation,'9223372036854775807');
});
test('reject untrusted scopes, broken lineage, secrets and invalid metadata',()=>{
 for(const invalid of [
  null,{...page,generation:'01'},{...page,generation:'9223372036854775808'},{...page,generation:5},{...page,generation:'1'},
  {...page,headRevision:'r1'},{...page,headRevision:null},{...page,spaceId:'other'},{...page,truncated:true},
  {...page,revisions:[entry('r2','r1'),entry('r2',null)]},
  {...page,revisions:[entry('r2','r3'),entry('r1',null)]},
  {...page,revisions:[entry('r2','r1'),entry('r1','r2')]},
  {...page,revisions:[entry('r2','r1'),{...entry('r1',null),actorId:'private'}]},
  {...page,revisions:[entry('r2','r1'),{...entry('r1',null),publishedAt:'2026-02-31T00:00:00.000Z'}]},
  {...page,revisions:[entry('r2','r1'),{...entry('r1',null),mapSha256:null}]},
 ]) assert.throws(()=>revisionHistory(invalid),/Invalid revision history/);
});
test('hard limit with explicit lookahead and cycle rejection',()=>{
 const revisions=Array.from({length:512},(_,i)=>entry('r'+i,'r'+(i+1)));
 const bounded={headRevision:'r0',generation:'513',revisions,truncated:true};
 assert.equal(revisionHistory(bounded).revisions.length,512);
 assert.throws(()=>revisionHistory({...bounded,truncated:false}));
 assert.throws(()=>revisionHistory({...bounded,generation:'512'}));
 assert.throws(()=>revisionHistory({...bounded,revisions:[...revisions,entry('r512',null)]}));
 assert.throws(()=>revisionHistory({...bounded,revisions:[...revisions.slice(0,-1),entry('r511','r0')]}));
 const exact={...bounded,generation:'512',truncated:false,revisions:[...revisions.slice(0,-1),entry('r511',null)]};
 assert.equal(revisionHistory(exact).revisions.length,512);
});
