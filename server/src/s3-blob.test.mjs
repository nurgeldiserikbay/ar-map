import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {S3Client,GetObjectCommand,PutObjectCommand} from '@aws-sdk/client-s3';
import {createS3BlobCache,objectKey,s3Config} from './s3-blob.mjs';
import {loadPublishedBlob} from './published-blob.mjs';
const bytes=Buffer.from('{"map":1}'),digest=createHash('sha256').update(bytes).digest('hex');
const meta={spaceId:'s',mapId:'m',revision_id:'r1',generation:'1',digest,bytes:bytes.length};
const cfg={bucket:'ar-map-private',region:'auto',endpoint:'https://s3.example.invalid'};
test('trusted endpoint and scoped object keys',()=>{
 assert.match(objectKey(meta),/^armap\/v1\/[a-f0-9]{64}\/[a-f0-9]{64}\/[a-f0-9]{64}$/);
 assert.notEqual(objectKey(meta),objectKey({...meta,spaceId:'other'}));
 assert.throws(()=>objectKey({...meta,spaceId:'../escape'}),/INVALID_BLOB_METADATA/);
 assert.throws(()=>s3Config({...cfg,endpoint:'http://s3.example.invalid'}),/INVALID_S3_CONFIG/);
 assert.throws(()=>s3Config({...cfg,endpoint:'https://user:pass@s3.example.invalid'}),/INVALID_S3_CONFIG/);
 assert.equal(s3Config(cfg).clientConfig.maxAttempts,1);
});
test('verified writes and bounded reads, no public ACL',async()=>{
 let written;
 const cache=createS3BlobCache({...cfg,client:{send:async(command,{abortSignal})=>{
  assert.ok(abortSignal);
  if(command instanceof PutObjectCommand){written=command.input;return {}}
  assert.ok(command instanceof GetObjectCommand);assert.equal(command.input.Key,written.Key);
  return {ContentLength:bytes.length,Body:Readable.from([bytes.subarray(0,3),bytes.subarray(3)])}
 }}});
 await cache.put(meta,bytes);assert.equal(written.ACL,undefined);assert.deepEqual(written.Body,bytes);
 assert.deepEqual(await cache.get(meta),bytes);
 await assert.rejects(cache.put(meta,Buffer.alloc(bytes.length)),/BLOB_INTEGRITY/);
});
test('corrupt, oversized, truncated and unavailable objects are misses',async()=>{
 for(const reply of [{ContentLength:bytes.length,Body:Readable.from([Buffer.alloc(bytes.length)])},{ContentLength:bytes.length,Body:Readable.from([Buffer.alloc(bytes.length+1)])},{ContentLength:bytes.length,Body:Readable.from([bytes.subarray(1)])},{ContentLength:bytes.length+1,Body:Readable.from([bytes])}]){
  const cache=createS3BlobCache({...cfg,client:{send:async()=>reply}});
  assert.equal(await cache.get(meta),null);
 }
 const cache=createS3BlobCache({...cfg,client:{send:async()=>{throw Error('private')}}});
 assert.equal(await cache.get(meta),null);
 const result=await loadPublishedBlob({db:{query:async(sql)=>({rows:[sql.includes('metadata')?meta:{...meta,body:bytes}]})},cache,tokenDigest:'a'.repeat(64),spaceId:'s',mapId:'m'});
 assert.deepEqual(result.body,bytes);
});
test('deadline aborts request and stalled body',async()=>{
 let signal;
 const cache=createS3BlobCache({...cfg,timeoutMs:20,client:{send:async(_,o)=>{signal=o.abortSignal;return new Promise(()=>{})}}});
 assert.equal(await cache.get(meta),null);assert.equal(signal.aborted,true);
 const body=new Readable({read(){}});
 const slow=createS3BlobCache({...cfg,timeoutMs:20,client:{send:async()=>({ContentLength:bytes.length,Body:body})}});
 assert.equal(await slow.get(meta),null);assert.equal(body.destroyed,true);
});

test('official SDK signs and transmits exact bytes over loopback test protocol',async t=>{
 let stored,authorized=true,requestPath;
 const server=createServer(async(req,res)=>{
  authorized&&=typeof req.headers.authorization==='string'&&req.headers.authorization.startsWith('AWS4-HMAC-SHA256 ');
  requestPath=req.url;
  if(req.method==='PUT'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   stored=Buffer.concat(chunks);res.writeHead(200,{'etag':'"test"'});res.end();
  }else if(req.method==='GET'&&stored){
   res.writeHead(200,{'content-length':stored.length,'content-type':'application/octet-stream'});res.end(stored);
  }else{res.writeHead(404);res.end()}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r)}));
 const options={...cfg,region:'us-east-1',endpoint:'http://127.0.0.1:'+server.address().port,allowInsecureLoopback:true,timeoutMs:2000};
 const client=new S3Client({...s3Config(options).clientConfig,credentials:{accessKeyId:'test-key',secretAccessKey:'test-secret'}});
 t.after(()=>client.destroy());
 const cache=createS3BlobCache({...options,client});
 await cache.put(meta,bytes);
 assert.deepEqual(stored,bytes);assert.equal(requestPath.split('?')[0],'/'+cfg.bucket+'/'+objectKey(meta));
 assert.deepEqual(await cache.get(meta),bytes);assert.equal(authorized,true);
});
