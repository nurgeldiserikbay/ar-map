import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createFileBlobCache} from './blob-cache.mjs';
import {loadPublishedBlob} from './published-blob.mjs';
const body=Buffer.from('{"map":1}'),digest=createHash('sha256').update(body).digest('hex');
const meta={spaceId:'s',mapId:'m',revision_id:'r1',generation:'1',digest,bytes:body.length};
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'armap-blob-'));t.after(()=>rm(root,{recursive:true,force:true}));return {root,cache:await createFileBlobCache(root)}}
test('private scoped file cache verifies length and digest, repairs corruption',async t=>{
 const {root,cache}=await fixture(t);
 assert.equal(await cache.get(meta),null);
 await Promise.all([cache.put(meta,body),cache.put(meta,body)]);
 assert.deepEqual(await cache.get(meta),body);
 assert.equal(await cache.get({...meta,spaceId:'another'}),null);
 const names=await readdir(root);assert.equal(names.length,1);
 await writeFile(join(root,names[0]),Buffer.alloc(body.length));
 assert.equal(await cache.get(meta),null);
 await assert.rejects(cache.put(meta,Buffer.alloc(body.length)),/BLOB_INTEGRITY/);
 await cache.put(meta,body);assert.deepEqual(await cache.get(meta),body);
});
test('cache never consulted when authorization denied',async()=>{
 let touched=false;
 await assert.rejects(loadPublishedBlob({db:{query:async()=>{throw Object.assign(Error('denied'),{code:'42501'})}},cache:{get:async()=>{touched=true}},tokenDigest:'a'.repeat(64),spaceId:'s',mapId:'m'}),{code:'ACCESS_DENIED'});
 assert.equal(touched,false);
});
test('cache hit skips full DB bytes; miss reauthorizes and uses newer revision',async t=>{
 const {cache}=await fixture(t);await cache.put(meta,body);
 let calls=0;const args={db:{query:async(sql)=>{calls++;assert.match(sql,/published_blob_metadata/);return {rows:[meta]}}},cache,tokenDigest:'a'.repeat(64),spaceId:'s',mapId:'m'};
 assert.deepEqual((await loadPublishedBlob(args)).body,body);assert.equal(calls,1);
 const newBody=Buffer.from('{"map":2}'),newDigest=createHash('sha256').update(newBody).digest('hex');
 const fresh={...meta,revision_id:'r2',generation:'2',digest:newDigest,body:newBody};
 const result=await loadPublishedBlob({...args,cache:{get:async()=>null,put:async(m,b)=>{assert.equal(m.revision_id,'r2');assert.deepEqual(b,newBody)}},db:{query:async(sql)=>({rows:[sql.includes('metadata')?meta:fresh]})}});
 assert.equal(result.generation,'2');assert.deepEqual(result.body,newBody);
});
test('corrupt authoritative blob is never returned',async()=>{
 await assert.rejects(loadPublishedBlob({db:{query:async()=>({rows:[{...meta,body:Buffer.alloc(body.length)}]})},tokenDigest:'a'.repeat(64),spaceId:'s',mapId:'m'}),{code:'INTEGRITY'});
});
test('symlink cache root is rejected',async t=>{
 if(process.platform==='win32')return t.skip('symlink privileges vary');
 const {root}=await fixture(t),link=root+'-link';
 await symlink(root,link);t.after(()=>rm(link,{force:true}));
 await assert.rejects(createFileBlobCache(link),/UNSAFE_CACHE_ROOT/);
});

test('byte and entry budgets evict old entries and skip oversized writes',async t=>{
 const {root}=await fixture(t);const cache=await createFileBlobCache(root,{maxBytes:body.length*2,maxEntries:1});
 await cache.put(meta,body);const next={...meta,revision_id:'r2'};await cache.put(next,body);
 assert.equal(await cache.get(meta),null);assert.deepEqual(await cache.get(next),body);assert.equal((await readdir(root)).length,1);
 const tiny=await createFileBlobCache(root,{maxBytes:1,maxEntries:1});await tiny.put(meta,body);assert.equal((await readdir(root)).length,0);
});
test('startup enforces existing budget and concurrent writes stay bounded',async t=>{
 const {root,cache}=await fixture(t);await cache.put(meta,body);await cache.put({...meta,revision_id:'r2'},body);
 const bounded=await createFileBlobCache(root,{maxBytes:body.length,maxEntries:1});
 assert.equal((await readdir(root)).length,1);
 await Promise.all(Array.from({length:20},(_,i)=>bounded.put({...meta,revision_id:'new'+i},body)));
 assert.equal((await readdir(root)).length,1);
 await assert.rejects(createFileBlobCache(root,{maxBytes:0}),/INVALID_CACHE_BUDGET/);
});
