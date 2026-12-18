import {createDbPool,verifyDbRole} from '../src/postgres.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {createProcessLoadDiagnostics,loopDelaySummary} from './process-load-diagnostics.mjs';
import {createFileBlobCache} from '../src/blob-cache.mjs';
import {createMapServer} from '../src/http.mjs';
import {createRequestGuard,createPeerLimiter} from '../src/request-limits.mjs';
if(process.env.AR_MAP_PROCESS_LOAD_TEST!=='1'||!process.send)throw Error('CI_ONLY');
const u=new URL(process.env.AR_MAP_TEST_API_URL);
if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/armap'||u.username!=='ar_map_api_test')throw Error('CI_ONLY');
const pool=createDbPool(process.env.AR_MAP_TEST_API_URL,{max:4});
await verifyDbRole(pool,'ar_map_api');
const mode=process.env.AR_MAP_PROCESS_LOAD_CACHE??'off';
if(!['off','file'].includes(mode))throw Error('CI_ONLY');
const cacheDir=mode==='file'?await mkdtemp(join(tmpdir(),'armap-process-cache-')):null;
const blobCache=cacheDir?await createFileBlobCache(cacheDir,{maxBytes:64*1024*1024,maxEntries:128}):undefined;
// Pin the existing API baseline explicitly; the parent sizes its bounded load client to this limit.
const maxConcurrent=16;
const diagnostics=createProcessLoadDiagnostics(pool),db=diagnostics.db;
const delay=monitorEventLoopDelay({resolution:10});delay.enable();
const server=createMapServer({maxConcurrent,db,blobCache,requestGuard:createRequestGuard({db,peerLimiter:createPeerLimiter({limit:2000})})});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
process.on('message',m=>{
 if(m?.kind==='ready')process.send?.({kind:'ready',ok:true,port:server.address().port,maxConcurrent});
 if(m?.kind==='sample'){
  try{
   const {rss,heapUsed,external,arrayBuffers}=process.memoryUsage(),database=diagnostics.snapshotAndReset(),eventLoop=loopDelaySummary(delay);
   delay.reset();process.send?.({kind:'sample',ok:true,memory:{rss,heapUsed,external,arrayBuffers},cpu:process.cpuUsage(),database,eventLoop});
  }catch{process.send?.({kind:'sample',ok:false});}
 }
});
let stopping=false;
async function stop(){if(stopping)return;stopping=true;delay.disable();server.closeAllConnections();await new Promise(r=>server.close(r));await pool.end();if(cacheDir)await rm(cacheDir,{recursive:true,force:true});if(process.connected)process.disconnect();}
process.once('SIGTERM',()=>{stop().catch(()=>process.exit(1));});
process.once('disconnect',()=>{stop().catch(()=>process.exit(1));});
