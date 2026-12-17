import {createReadiness} from './readiness.mjs';
import {createDbPool,verifyDbRole,verifyNoDirectIssuance} from './postgres.mjs';
import {createFileBlobCache} from './blob-cache.mjs';
import {createPeerLimiter,createRequestGuard,parseTrustedProxies} from './request-limits.mjs';
import {parseCorsOrigins} from './cors.mjs';
import {createMapServer} from './http.mjs';
import {createMetrics,startMetricsListener} from './metrics.mjs';
let pool,server,blobCache,metricsListener,readiness;
async function start(){
 const port=Number(process.env.PORT??8080),host=process.env.HOST??'127.0.0.1';
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('INVALID_PORT');
 // Plain HTTP is loopback-only unless explicitly behind a trusted TLS proxy.
 if(!['127.0.0.1','::1','localhost'].includes(host)&&process.env.TRUST_TLS_PROXY!=='1')throw Error('TLS_PROXY_REQUIRED');
 pool=createDbPool(process.env.DATABASE_URL);
 await verifyDbRole(pool,'ar_map_api');
 if(process.env.MAP_FORBID_DIRECT_ISSUANCE==='1')await verifyNoDirectIssuance(pool);
 else if(process.env.MAP_FORBID_DIRECT_ISSUANCE!==undefined)throw Error('INVALID_MAP_FORBID_DIRECT_ISSUANCE');
 readiness=createReadiness({db:pool});if(!await readiness.check())throw Error('SCHEMA_NOT_READY');
 const {studioAdapters}=await import('../studio/runtime.mjs');
 const studio=await studioAdapters({db:pool,enabled:process.env.MAP_STUDIO_ENABLED,signedPolicy:process.env.MAP_FORBID_DIRECT_ISSUANCE});
 const bucket=process.env.MAP_S3_BUCKET,dir=process.env.MAP_BLOB_CACHE_DIR;
 if(bucket&&dir)throw Error('MULTIPLE_BLOB_CACHES');
 if(!bucket&&(process.env.MAP_S3_REGION||process.env.MAP_S3_ENDPOINT||process.env.MAP_S3_TIMEOUT_MS))throw Error('INCOMPLETE_S3_CONFIG');
 if(bucket){
  const {createS3BlobCache}=await import('./s3-blob.mjs');
  blobCache=createS3BlobCache({bucket,region:process.env.MAP_S3_REGION,endpoint:process.env.MAP_S3_ENDPOINT,timeoutMs:Number(process.env.MAP_S3_TIMEOUT_MS??3000)});
 }else if(dir)blobCache=await createFileBlobCache(dir,{maxBytes:Number(process.env.MAP_FILE_CACHE_MAX_BYTES??268435456),maxEntries:Number(process.env.MAP_FILE_CACHE_MAX_ENTRIES??1024)});
 const metrics=process.env.MAP_METRICS_PORT===undefined?undefined:createMetrics({service:'api'});
 const db=metrics?metrics.wrapDb(pool):pool;
 if(metrics)metricsListener=await startMetricsListener({metrics,pool,port:Number(process.env.MAP_METRICS_PORT)});
 const requestGuard=createRequestGuard({db,peerLimiter:createPeerLimiter({limit:Number(process.env.MAP_PEER_LIMIT??600)})});
 const int=(name,fallback,min,max)=>{const v=process.env[name]===undefined?fallback:Number(process.env[name]);if(!Number.isInteger(v)||v<min||v>max)throw Error('INVALID_'+name);return v};
 const trustedProxies=parseTrustedProxies(process.env.MAP_TRUSTED_PROXIES),corsOrigins=parseCorsOrigins(process.env.MAP_CORS_ORIGINS);
 const streamOptions={maxStreams:int('MAP_MAX_STREAMS',8,1,64),maxPerToken:int('MAP_MAX_STREAMS_PER_TOKEN',2,1,64),...(process.env.MAP_MAX_STREAMS_PER_ACTOR===undefined?{}:{maxPerActor:int('MAP_MAX_STREAMS_PER_ACTOR',4,1,64)})};
 server=createMapServer({...studio,db,blobCache,requestGuard,metrics,readiness,trustedProxies,corsOrigins,streamOptions,maxUploads:int('MAP_MAX_UPLOADS',4,1,16)});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve)});
 console.log('AR_MAP_LISTENING');
}
let stopping=false;
async function stop(){
 if(stopping)return;stopping=true;readiness?.stop();
 const deadline=setTimeout(()=>process.exit(1),12000);deadline.unref();
 try{if(server?.listening)await new Promise(r=>server.close(r));blobCache?.close?.();await metricsListener?.close();if(pool)await pool.end();clearTimeout(deadline)}
 catch{process.exitCode=1}
}
process.once('SIGTERM',stop);process.once('SIGINT',stop);
try{await start()}catch{console.error('AR_MAP_START_FAILED');process.exitCode=1;await stop()}
