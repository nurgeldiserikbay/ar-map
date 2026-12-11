import {createHash} from 'node:crypto';
import {S3Client,GetObjectCommand,PutObjectCommand} from '@aws-sdk/client-s3';
import {MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
import {validBlob} from './blob-cache.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
export function objectKey(meta){
 if(!meta||![meta.spaceId,meta.mapId,meta.revision_id].every(id)||typeof meta.digest!=='string'||!/^[0-9a-f]{64}$/.test(meta.digest)||!Number.isInteger(meta.bytes)||meta.bytes<1||meta.bytes>MAX_MAP_BYTES)throw Error('INVALID_BLOB_METADATA');
 return 'armap/v1/'+sha(meta.spaceId)+'/'+sha(JSON.stringify([meta.spaceId,meta.mapId]))+'/'+sha(JSON.stringify([meta.revision_id,meta.digest]));
}
export function s3Config({bucket,region,endpoint,timeoutMs=3000,allowInsecureLoopback=false}){
 if(typeof bucket!=='string'||!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)||typeof region!=='string'||!/^[a-z0-9-]{1,64}$/.test(region)||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw Error('INVALID_S3_CONFIG');
 let url;
 if(endpoint!==undefined){
  try{url=new URL(endpoint)}catch{throw Error('INVALID_S3_CONFIG')}
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||(url.protocol!=='https:'&&!(allowInsecureLoopback&&url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))))throw Error('INVALID_S3_CONFIG');
 }
 return {bucket,timeoutMs,clientConfig:{region,...(url?{endpoint:url.origin}:{}),forcePathStyle:!!url,maxAttempts:1,ignoreConfiguredEndpointUrls:true,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'}};
}
// Explicit deadline covers response body as well as request headers. Abort is
// propagated to SDK and stream; a late SDK response is destroyed, not read.
async function within(ms,work){
 const controller=new AbortController();let timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('BLOB_TIMEOUT'))},ms)});
 try{return await Promise.race([Promise.resolve().then(()=>work(controller.signal)),deadline])}
 finally{clearTimeout(timer)}
}
export function createS3BlobCache(options){
 const {bucket,timeoutMs,clientConfig}=s3Config(options);
 const client=options.client??new S3Client(clientConfig),ownsClient=!options.client;
 return Object.freeze({
  async get(meta){
   const Key=objectKey(meta);
   try{return await within(timeoutMs,async signal=>{
    const r=await client.send(new GetObjectCommand({Bucket:bucket,Key}),{abortSignal:signal});
    const body=r.Body;
    if(signal.aborted||!body||typeof body[Symbol.asyncIterator]!=='function'||r.ContentLength!==meta.bytes){body?.destroy?.();return null}
    const abort=()=>body.destroy?.(Error('BLOB_TIMEOUT'));
    signal.addEventListener('abort',abort,{once:true});
    try{
     const buffer=Buffer.alloc(meta.bytes);let offset=0;
     for await(const chunk of body){
      if(signal.aborted||!(chunk instanceof Uint8Array)||offset+chunk.byteLength>buffer.length){body.destroy?.();return null}
      buffer.set(chunk,offset);offset+=chunk.byteLength;
     }
     return !signal.aborted&&offset===buffer.length&&validBlob(buffer,meta)?buffer:null;
    }finally{signal.removeEventListener('abort',abort);body.destroy?.()}
   })}catch{return null}
  },
  async put(meta,bytes){
   const Key=objectKey(meta);
   if(!validBlob(bytes,meta))throw Error('BLOB_INTEGRITY');
   // Same immutable key always implies identical verified bytes; no client ACL.
   await within(timeoutMs,signal=>client.send(new PutObjectCommand({Bucket:bucket,Key,Body:bytes,ContentLength:bytes.length,ContentType:'application/octet-stream',CacheControl:'private, no-store'}),{abortSignal:signal}));
  },
  close(){if(ownsClient)client.destroy()}
 });
}
