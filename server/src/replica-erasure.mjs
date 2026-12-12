import {createHash} from 'node:crypto';
import {lstat,realpath,unlink,readdir} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {S3Client,ListObjectVersionsCommand,ListObjectsV2Command,DeleteObjectsCommand} from '@aws-sdk/client-s3';
import {s3Config} from './s3-blob.mjs';
import {erasureInventory} from './erasure-inventory.mjs';
const missing=e=>e?.code==='ENOENT';
const fail=()=>{throw Error('REPLICA_CLEARANCE_UNVERIFIED')};
function requireDrained(drained){if(drained!==true)throw Error('WRITERS_NOT_DRAINED')}
// Operator-only: the caller must establish exclusive maintenance, including
// all replicas, queued puts, restore jobs and workers. This flag is not a lock.
export async function clearLocalReplica({plan,root,drained=false}){
 requireDrained(drained);
 const inventory=erasureInventory(plan);
 if(typeof root!=='string'||!isAbsolute(root))throw Error('INVALID_CACHE_ROOT');
 const st=await lstat(root);
 if(!st.isDirectory()||st.isSymbolicLink()||(process.platform!=='win32'&&(st.mode&0o077)!==0))throw Error('UNSAFE_CACHE_ROOT');
 const dir=await realpath(root);
 // Older temporary files do not encode space identity. Never delete another
 // space's possible data here, and never report clearance while they remain.
 const noOrphans=async()=>{const d=await readdir(dir);if(d.some(n=>n.startsWith('.tmp-')))fail()};
 await noOrphans();
 for(const {local} of inventory.objects){
  const path=join(dir,local);
  try{const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)fail();await unlink(path)}catch(e){if(!missing(e))throw e}
 }
 for(const {local} of inventory.objects){
  try{await lstat(join(dir,local));fail()}catch(e){if(!missing(e))throw e}
 }
 await noOrphans();
 return {spaceId:inventory.spaceId,planDigest:inventory.planDigest,listedKeysAbsent:true};
}
const sha=x=>createHash('sha256').update(x).digest('hex');
async function boundedSend(client,command,ms){
 const controller=new AbortController();let timer;
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('REPLICA_TIMEOUT'))},ms)});
 try{return await Promise.race([Promise.resolve().then(()=>client.send(command,{abortSignal:controller.signal})),timeout])}
 finally{clearTimeout(timer)}
}
function entries(page,prefix){
 if(!page||typeof page.IsTruncated!=='boolean')fail();
 const objects=[];
 for(const list of [page.Versions??[],page.DeleteMarkers??[]]){
  if(!Array.isArray(list))fail();
  for(const v of list){
   if(!v||typeof v.Key!=='string'||!v.Key.startsWith(prefix)||v.Key.length<=prefix.length||v.Key.length>1024||typeof v.VersionId!=='string'||!v.VersionId||v.VersionId.length>2048)fail();
   objects.push({Key:v.Key,VersionId:v.VersionId});
  }
 }
 if(objects.length>1000||new Set(objects.map(x=>JSON.stringify(x))).size!==objects.length)fail();
 if(page.IsTruncated&&!objects.length)fail();
 return objects;
}
// Scope includes orphan cloud keys under the exact space prefix, not just
// published revisions. Delete every version and delete marker, then verify.
// Re-list the first page after each deletion rather than mutating a paginated list.
export async function clearS3Replica({plan,drained=false,maxRounds=100,client:injected,...options}){
 requireDrained(drained);
 const inventory=erasureInventory(plan);
 const {bucket,timeoutMs,clientConfig}=s3Config(options);
 if(!Number.isInteger(maxRounds)||maxRounds<1||maxRounds>1000)throw Error('INVALID_CLEARANCE_BUDGET');
 const prefix='armap/v1/'+sha(inventory.spaceId)+'/';
 const client=injected??new S3Client(clientConfig);
 let removed=0;
 try{
  for(let round=0;round<=maxRounds;round++){
   const list=await boundedSend(client,new ListObjectVersionsCommand({Bucket:bucket,Prefix:prefix,MaxKeys:1000}),timeoutMs);
   const objects=entries(list,prefix);
   if(objects.length===0){
    const current=await boundedSend(client,new ListObjectsV2Command({Bucket:bucket,Prefix:prefix,MaxKeys:1}),timeoutMs);
    if(!current||current.IsTruncated!==false||current.KeyCount!==0||(current.Contents!==undefined&&(!Array.isArray(current.Contents)||current.Contents.length!==0)))fail();
    return {spaceId:inventory.spaceId,planDigest:inventory.planDigest,versionsDeleted:removed,cloudPrefixEmpty:true};
   }
   if(round===maxRounds)fail();
   const result=await boundedSend(client,new DeleteObjectsCommand({Bucket:bucket,Delete:{Objects:objects,Quiet:false}}),timeoutMs);
   if(!result||!Array.isArray(result.Deleted)||result.Errors!==undefined&&(!Array.isArray(result.Errors)||result.Errors.length!==0))fail();
   const expected=new Set(objects.map(v=>JSON.stringify([v.Key,v.VersionId])));
   for(const v of result.Deleted){
    // AWS may return DeleteMarkerVersionId instead of VersionId for marker removal.
    if(!expected.delete(JSON.stringify([v.Key,v.VersionId??v.DeleteMarkerVersionId])))fail();
   }
   if(expected.size)fail();
   removed+=objects.length;
  }
  fail();
 }finally{if(!injected)client.destroy()}
}
