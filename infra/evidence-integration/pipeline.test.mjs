import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createMetrics} from '../../server/src/metrics.mjs';
import {parseSnapshot} from '../resource-evidence/collect.mjs';
import {collect} from '../evidence/probe.mjs';
import {runLoad} from '../../server/load/load.mjs';
import {analyze} from '../soak/analyze.mjs';
import {summarize} from '../evidence-summary/summarize.mjs';
import {validateReport,gates} from '../acceptance/validate.mjs';

async function fixture(handler,run){
 const server=createServer(handler);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{return await run(server.address().port);}
 finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}
test('real evidence modules interoperate on synthetic staging; no release authorization',async()=>{
 const commit='a'.repeat(40),imageDigest='sha256:'+'b'.repeat(64);
 const startedAt=new Date().toISOString();
 const probes=await fixture((q,r)=>r.end('ok'),async a=>fixture((q,r)=>r.end('ok'),async b=>collect({AR_MAP_ENV:'staging',AR_MAP_DISPOSABLE_PROBE:'YES',API_LOOPBACK_PORT:String(a),IDENTITY_LOOPBACK_PORT:String(b)})));
 assert.equal(probes.allHttp200,true);
 let clock=0;
 const load=await runLoad({fixture:'disposable-load-v1',url:'http://127.0.0.1:18080',spaceId:'fixture-space',mapId:'fixture-map',generation:1,tokens:['a'.repeat(43)],rate:1,seconds:1,concurrency:1,timeoutMs:500},{clock:()=>clock,wait:async ms=>{clock+=ms;},fetchImpl:async()=>{clock+=5;return new Response('ok',{headers:{'x-map-generation':'1','x-map-revision':'fixture'}});}});
 assert.equal(load.success,1);
 const metrics=Object.fromEntries(['api','identity'].map(service=>[service,createMetrics({service,now:()=>0})]));
 const samples=Array.from({length:61},(_,i)=>({collectedAt:new Date(Date.parse(startedAt)+i*60000).toISOString(),samples:['api','identity'].map(service=>{
  const raw=metrics[service].render({pool:{totalCount:2,idleCount:1,waitingCount:0},delay:{percentile:()=>10000000}});
  return {...parseSnapshot(raw,service),uptimeSeconds:100+i*60,rssBytes:100*1024*1024,heapBytes:20*1024*1024};
 })}));
 const soak=analyze({schema:1,environment:'staging',commit,imageDigest,samples});
 const endedAt=new Date(Date.parse(startedAt)+3600000+60000).toISOString();
 const bundle={schema:1,environment:'staging',commit,imageDigest,startedAt,endedAt,evidence:Object.entries({probe:probes,load,soak}).map(([kind,result])=>({kind,commit,imageDigest,collectedAt:endedAt,artifactRef:'synthetic-'+kind,result}))};
 const summary=summarize(bundle);
 assert.deepEqual(summary.sections.map(x=>x.status),['CLEAR','CLEAR','CLEAR']);
 assert.equal(summary.releaseAuthorized,false);
 const report={schema:1,environment:'staging',commit,imageDigest,startedAt,endedAt,reviewerRef:'synthetic-review',gates:gates.map(id=>({id,status:'NOT_RUN',evidenceRefs:[],reasonCode:'synthetic-only'}))};
 assert.equal(validateReport(report).structurallyComplete,false);
 assert.deepEqual(validateReport(report).pending,gates);
 bundle.evidence[1].commit='c'.repeat(40);
 assert.throws(()=>summarize(bundle),/INVALID_EVIDENCE_BUNDLE/);
});
