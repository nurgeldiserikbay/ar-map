import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm,readFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {fileBlobKey} from './blob-cache.mjs';
import {objectKey} from './s3-blob.mjs';
import {clearLocalReplica,clearS3Replica} from './replica-erasure.mjs';
const m={spaceId:'s',mapId:'m',revision_id:'r',digest:'a'.repeat(64),bytes:3};
const plan={spaceId:'s',state:'revoked',planDigest:'b'.repeat(64),blobs:[m]};
const config={bucket:'private-cache',region:'us-east-1',plan,drained:true,timeoutMs:1000};
const k=objectKey(m),other=objectKey({...m,spaceId:'other'}),prefix=k.slice(0,k.lastIndexOf('/',k.lastIndexOf('/')-1)+1);
test('local cleanup exact keys, idempotent, unrelated space untouched',async t=>{
 const root=await mkdtemp(join(tmpdir(),'armap-erasure-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const a=join(root,fileBlobKey(m)),b=join(root,fileBlobKey({...m,spaceId:'other'}));
 await writeFile(a,'abc');await writeFile(b,'xyz');
 await assert.rejects(clearLocalReplica({plan,root}),/WRITERS_NOT_DRAINED/);
 assert.equal((await clearLocalReplica({plan,root,drained:true})).listedKeysAbsent,true);
 await assert.rejects(readFile(a),{code:'ENOENT'});assert.equal(await readFile(b,'utf8'),'xyz');
 await clearLocalReplica({plan,root,drained:true});
 await writeFile(join(root,'.tmp-orphan'),'unknown');
 await assert.rejects(clearLocalReplica({plan,root,drained:true}),/UNVERIFIED/);
});
test('cloud clears all scoped versions, markers and orphan keys; verifies empty prefix',async()=>{
 const orphan=prefix+'orphan',remaining=[{Key:k,VersionId:'1'},{Key:k,VersionId:'2'},{Key:orphan,VersionId:'null'},{Key:k,VersionId:'marker'},{Key:other,VersionId:'foreign'}];
 const client={async send(cmd){
  const {Prefix,Delete}=cmd.input;
  if(cmd.constructor.name==='ListObjectVersionsCommand'){
   assert.equal(Prefix,prefix);const scoped=remaining.filter(v=>v.Key.startsWith(Prefix)),batch=scoped.slice(0,2);
   return {IsTruncated:scoped.length>2,Versions:batch.filter(v=>v.VersionId!=='marker'),DeleteMarkers:batch.filter(v=>v.VersionId==='marker')};
  }
  if(cmd.constructor.name==='DeleteObjectsCommand'){
   for(const v of Delete.Objects){const i=remaining.findIndex(x=>x.Key===v.Key&&x.VersionId===v.VersionId);assert.ok(i>=0);remaining.splice(i,1)}
   return {Deleted:Delete.Objects};
  }
  assert.equal(cmd.constructor.name,'ListObjectsV2Command');assert.equal(Prefix,prefix);return {IsTruncated:false,KeyCount:0,Contents:[]};
 }};
 const result=await clearS3Replica({...config,client});assert.equal(result.versionsDeleted,4);assert.equal(result.cloudPrefixEmpty,true);assert.deepEqual(remaining,[{Key:other,VersionId:'foreign'}]);
 assert.equal((await clearS3Replica({...config,client})).versionsDeleted,0);
});
test('cloud fails closed on foreign key, partial delete, hidden current data and exhausted budget',async()=>{
 for(const variant of ['foreign','partial','hidden','budget']){
  let deletes=0;const client={async send(cmd){
   switch(cmd.constructor.name){
    case 'ListObjectVersionsCommand':return {IsTruncated:false,Versions:variant==='hidden'?[]:[{Key:variant==='foreign'?other:k,VersionId:'v'}]};
    case 'DeleteObjectsCommand':deletes++;return variant==='partial'?{Deleted:[],Errors:[{Code:'AccessDenied'}]}:{Deleted:cmd.input.Delete.Objects};
    default:return {IsTruncated:false,KeyCount:1,Contents:[{Key:k}]};
   }
  }};
  await assert.rejects(clearS3Replica({...config,client,maxRounds:1}),/UNVERIFIED/);
  if(variant==='foreign'||variant==='hidden')assert.equal(deletes,0);
 }
});
test('missing version-list permission and deadline never produce clearance',async()=>{
 await assert.rejects(clearS3Replica({...config,client:{send:async()=>{throw Error('AccessDenied')}}}),/AccessDenied/);
 await assert.rejects(clearS3Replica({...config,timeoutMs:10,client:{send:()=>new Promise(()=>{})}}),/REPLICA_TIMEOUT/);
});
