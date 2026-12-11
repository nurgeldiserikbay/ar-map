import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createMetrics} from './metrics.mjs';
import {createMapServer} from './http.mjs';
test('fixed route labels and completion exactly once',()=>{
 let now=0;const m=createMetrics({service:'api',now:()=>now}),res=new EventEmitter();
 res.statusCode=200;res.writableFinished=true;
 m.request({url:'/v1/spaces/PRIVATE/maps/SECRET/anchors/ID?cursor=PRIVATE',method:'GET'},res);
 assert.match(m.render(),/armap_http_active 1\n/);now=20;res.emit('finish');res.emit('close');
 const out=m.render();assert.match(out,/armap_http_active 0\n/);assert.match(out,/armap_http_requests_total\{route="anchors",method="GET",outcome="2xx"\} 1/);
 assert.match(out,/armap_http_duration_seconds_bucket\{route="anchors",method="GET",le="0.025"\} 1/);
 assert.doesNotMatch(out,/PRIVATE|SECRET|cursor|anchors\/ID/);
});
test('bounded unknown labels, DB timings, abort and stream counters',async()=>{
 const m=createMetrics({service:'identity'}),r=new EventEmitter();r.writableFinished=false;
 m.request({url:'/secret?token=abc',method:'CUSTOM'},r);r.emit('close');
 const db=m.wrapDb({query:async x=>{if(x==='secret sql')throw Error('private');return {rows:[]}}});
 await db.query('another secret');await assert.rejects(db.query('secret sql'));
 const close=m.streamOpened();m.streamTerminal('ACCESS_DENIED');m.streamTerminal('user data');close();close();
 const out=m.render();assert.match(out,/outcome="aborted"\} 1/);assert.match(out,/armap_db_queries_total\{outcome="ok"\} 1/);assert.match(out,/armap_db_queries_total\{outcome="error"\} 1/);assert.match(out,/armap_stream_active 0/);assert.match(out,/armap_stream_terminal_total\{reason="other"\} 1/);assert.doesNotMatch(out,/secret|CUSTOM|user data|token=abc/);
});
test('HTTP instrumentation includes rejected requests; metrics not public',async t=>{
 const metrics=createMetrics({service:'api'}),server=createMapServer({db:{query:async()=>assert.fail('db')},metrics});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r)}));
 const base='http://127.0.0.1:'+server.address().port;
 for(const p of ['/healthz','/metrics','/v1/spaces/s/maps/m/stream']){const res=await fetch(base+p);await res.text()}
 const out=metrics.render();assert.match(out,/route="health",method="GET",outcome="2xx"\} 1/);assert.match(out,/route="stream",method="GET",outcome="4xx"\} 1/);assert.match(out,/route="other",method="GET",outcome="4xx"\} 1/);
});
