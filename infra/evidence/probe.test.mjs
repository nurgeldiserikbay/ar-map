import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {config,probe,collect} from './probe.mjs';
const env={AR_MAP_ENV:'staging',AR_MAP_DISPOSABLE_PROBE:'YES',API_LOOPBACK_PORT:'18080',IDENTITY_LOOPBACK_PORT:'18081'};
async function fixture(handler,run){const s=createServer(handler);await new Promise(r=>s.listen(0,'127.0.0.1',r));try{await run(s.address().port);}finally{s.closeAllConnections();await new Promise(r=>s.close(r));}}
test('requires explicit staging opt-in and distinct valid ports',()=>{assert.deepEqual(config(env),[18080,18081]);for(const change of [{AR_MAP_ENV:'production'},{AR_MAP_DISPOSABLE_PROBE:'NO'},{API_LOOPBACK_PORT:'0'},{API_LOOPBACK_PORT:'18081'},{API_LOOPBACK_PORT:'https://example.com'},{API_LOOPBACK_PORT:'65536'}])assert.throws(()=>config({...env,...change}));});
test('only HTTP 200 passes; response bodies never returned',async()=>fixture((req,res)=>{res.statusCode=req.url==='/healthz'?200:503;res.end('private-test-body');},async p=>{const a=await probe(p,'healthz');assert.equal(a.status,'PASS');assert.equal(JSON.stringify(a).includes('private-test-body'),false);assert.equal((await probe(p,'readyz')).status,'HTTP_ERROR');}));
test('oversized and stalled responses fail',async()=>{await fixture((q,r)=>r.end('x'.repeat(4097)),async p=>assert.equal((await probe(p,'healthz')).status,'OVERSIZE'));await fixture(()=>{},async p=>assert.equal((await probe(p,'readyz',{timeout:40})).status,'TIMEOUT'));});
test('collects four fixed probes without leaking ports or bodies',async()=>fixture((q,r)=>r.end('ok'),async a=>fixture((q,r)=>r.end('ok'),async b=>{const report=await collect({...env,API_LOOPBACK_PORT:String(a),IDENTITY_LOOPBACK_PORT:String(b)});assert.equal(report.checks.length,4);assert.equal(report.allHttp200,true);assert.equal(report.manualVerificationRequired,true);assert.equal(Object.hasOwn(report.checks[0],'port'),false);})));
