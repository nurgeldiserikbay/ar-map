import {createDbPool,verifyDbRole} from './postgres.mjs';
import {createFileBlobCache} from './blob-cache.mjs';
import {createPeerLimiter,createRequestGuard} from './request-limits.mjs';
import {createMapServer} from './http.mjs';
let pool,server;
async function start(){
 const port=Number(process.env.PORT??8080),host=process.env.HOST??'127.0.0.1';
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('INVALID_PORT');
 // Plain HTTP is loopback-only unless explicitly behind a trusted TLS proxy.
 if(!['127.0.0.1','::1','localhost'].includes(host)&&process.env.TRUST_TLS_PROXY!=='1')throw Error('TLS_PROXY_REQUIRED');
 pool=createDbPool(process.env.DATABASE_URL);
 await verifyDbRole(pool,'ar_map_api');
 const blobCache=process.env.MAP_BLOB_CACHE_DIR?await createFileBlobCache(process.env.MAP_BLOB_CACHE_DIR):undefined;
 const requestGuard=createRequestGuard({db:pool,peerLimiter:createPeerLimiter({limit:Number(process.env.MAP_PEER_LIMIT??600)})});
 server=createMapServer({db:pool,blobCache,requestGuard});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve)});
 console.log('AR_MAP_LISTENING');
}
let stopping=false;
async function stop(){
 if(stopping)return;stopping=true;
 const deadline=setTimeout(()=>process.exit(1),12000);deadline.unref();
 try{if(server?.listening)await new Promise(r=>server.close(r));if(pool)await pool.end();clearTimeout(deadline)}
 catch{process.exitCode=1}
}
process.once('SIGTERM',stop);process.once('SIGINT',stop);
try{await start()}catch{console.error('AR_MAP_START_FAILED');process.exitCode=1;await stop()}
