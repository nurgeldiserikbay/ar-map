import test from 'node:test';
import assert from 'node:assert/strict';
import {fileBlobKey} from './blob-cache.mjs';
import {objectKey} from './s3-blob.mjs';
import {erasureInventory} from './erasure-inventory.mjs';
const meta={spaceId:'s',mapId:'m',revision_id:'r1',digest:'a'.repeat(64),bytes:2};
const plan={spaceId:'s',state:'revoked',planDigest:'b'.repeat(64),blobs:[meta,{...meta,revision_id:'r2'}]};
test('erasure inventory matches existing cache keys for every revision',()=>{
 const r=erasureInventory(plan);
 assert.deepEqual(r.objects[0],{local:fileBlobKey(meta),cloud:objectKey(meta)});
 assert.notEqual(r.objects[0].cloud,r.objects[1].cloud);
 assert.equal(r.planDigest,plan.planDigest);
});
test('inventory rejects cross-space, duplicate, invalid key and active plans',()=>{
 for(const p of [{...plan,state:'active'},{...plan,blobs:[{...meta,spaceId:'other'}]},{...plan,blobs:[meta,meta]},{...plan,blobs:[{...meta,mapId:'../escape'}]}])assert.throws(()=>erasureInventory(p));
});
