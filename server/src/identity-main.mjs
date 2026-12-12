import {createReadiness} from './readiness.mjs';
import {createDbPool,verifyExchangeRole} from './postgres.mjs';
import {createAssertionVerifier,createIdentityExchange} from './identity-exchange.mjs';
import {createIdentityServer} from './identity-http.mjs';
import {createPeerLimiter,parseTrustedProxies} from './request-limits.mjs';
import {parseStrictJson} from './ingestion.mjs';
import {createMetrics,startMetricsListener} from './metrics.mjs';
let pool,server,metricsListener,readiness,stopping=false;
async function stop(){
 if(stopping)return;stopping=true;readiness?.stop();
 const timer=setTimeout(()=>process.exit(1),12000);timer.unref();
 try{if(server?.listening)await new Promise(r=>server.close(r));await metricsListener?.close();if(pool)await pool.end();clearTimeout(timer)}
 catch{process.exitCode=1}
}
process.once('SIGTERM',stop);process.once('SIGINT',stop);
try{
 const host=process.env.IDENTITY_HOST??'127.0.0.1',port=Number(process.env.IDENTITY_PORT??8081);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('INVALID_PORT');
 if(!['127.0.0.1','::1','localhost'].includes(host)&&process.env.IDENTITY_TRUST_TLS_PROXY!=='1')throw Error('TLS_PROXY_REQUIRED');
 const entries=parseStrictJson(Buffer.from(process.env.IDENTITY_ISSUERS_JSON??''));
 const verifyAssertion=createAssertionVerifier(entries);
 pool=createDbPool(process.env.IDENTITY_DATABASE_URL,{max:4});
 await verifyExchangeRole(pool);
 readiness=createReadiness({db:pool});if(!await readiness.check())throw Error('SCHEMA_NOT_READY');
 const metrics=process.env.IDENTITY_METRICS_PORT===undefined?undefined:createMetrics({service:'identity'});
 if(metrics)metricsListener=await startMetricsListener({metrics,pool,port:Number(process.env.IDENTITY_METRICS_PORT)});
 const exchange=createIdentityExchange({db:metrics?metrics.wrapDb(pool):pool,verifyAssertion});
 server=createIdentityServer({exchange,metrics,readiness,trustedProxies:parseTrustedProxies(process.env.IDENTITY_TRUSTED_PROXIES),peerLimiter:createPeerLimiter({limit:Number(process.env.IDENTITY_PEER_LIMIT??60)})});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve)});
 console.log('AR_MAP_IDENTITY_LISTENING');
}catch{console.error('AR_MAP_IDENTITY_START_FAILED');process.exitCode=1;await stop()}
