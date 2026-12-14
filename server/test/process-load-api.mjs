import {createDbPool,verifyDbRole} from '../src/postgres.mjs';
import {createMapServer} from '../src/http.mjs';
import {createRequestGuard,createPeerLimiter} from '../src/request-limits.mjs';
if(process.env.AR_MAP_PROCESS_LOAD_TEST!=='1'||!process.send)throw Error('CI_ONLY');
const u=new URL(process.env.AR_MAP_TEST_API_URL);
if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/armap'||u.username!=='ar_map_api_test')throw Error('CI_ONLY');
const pool=createDbPool(process.env.AR_MAP_TEST_API_URL,{max:4});
await verifyDbRole(pool,'ar_map_api');
const server=createMapServer({db:pool,requestGuard:createRequestGuard({db:pool,peerLimiter:createPeerLimiter({limit:2000})})});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
process.on('message',m=>{
 if(m?.kind==='ready')process.send?.({kind:'ready',ok:true,port:server.address().port});
 if(m?.kind==='sample'){const {rss,heapUsed,external,arrayBuffers}=process.memoryUsage();process.send?.({kind:'sample',ok:true,memory:{rss,heapUsed,external,arrayBuffers},cpu:process.cpuUsage()});}
});
let stopping=false;
async function stop(){if(stopping)return;stopping=true;server.closeAllConnections();await new Promise(r=>server.close(r));await pool.end();if(process.connected)process.disconnect();}
process.once('SIGTERM',()=>{stop().catch(()=>process.exit(1));});
process.once('disconnect',()=>{stop().catch(()=>process.exit(1));});
