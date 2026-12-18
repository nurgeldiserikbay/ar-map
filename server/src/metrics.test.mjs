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

test('Studio metrics use bounded operation labels, including rejected and malformed paths',()=>{
 const m=createMetrics({service:'api'}),prefix='/v1/spaces/PRIVATE_SPACE/maps/PRIVATE_MAP/studio/';
 const observe=(tail,method='GET',status=200)=>{
  const r=new EventEmitter();r.statusCode=status;r.writableFinished=true;
  m.request({url:prefix+tail,method},r);r.emit('finish');r.emit('close');
 };
 const cases=[
  ['tasks','GET','studio_tasks',200],
  ['tasks','POST','studio_tasks',201],
  ['tasks/PRIVATE_TASK','DELETE','studio_tasks',200],
  ['assignments','GET','studio_assignments',403],
  ['revisions','GET','studio_revisions',200],
  ['workers','GET','studio_workers',200],
  ['workers?after=PRIVATE_ACTOR','GET','studio_workers',200],
  ['tasks/PRIVATE_TASK/capture','POST','studio_capture',503],
  ['review-queue','GET','studio_review_queue',200],
  ['review-queue/PRIVATE_CANDIDATE/payload','GET','studio_review_payload',200],
  ['review-queue/PRIVATE_CANDIDATE/quality','GET','studio_review_quality',200],
 ];
 for(const [path,method,,status] of cases)observe(path,method,status);
 for(let i=0;i<1000;i++)observe('tasks/PRIVATE_'+i+'/capture','POST',503);
 for(const tail of ['tasks/PRIVATE_TASK/capture?token=PRIVATE','workers?after=PRIVATE&extra=PRIVATE',
  'workers?after='+ 'x'.repeat(81),'review-queue/PRIVATE_CANDIDATE/unknown','tasks/'+ 'x'.repeat(81),
  'assignments/PRIVATE','tasks/PRIVATE%2FTASK','unknown?token=PRIVATE'])observe(tail,'GET',404);
 observe('tasks/PRIVATE_TASK/capture','PRIVATE_METHOD',405);
 const out=m.render();
 for(const [,method,route,status] of cases){
  const count=route==='studio_workers'?2:route==='studio_capture'?1001:1;
  assert.ok(out.includes('armap_http_requests_total{route="'+route+'",method="'+method+'",outcome="'+Math.floor(status/100)+'xx"} '+count+'\n'),route);
 }
 assert.match(out,/armap_http_duration_seconds_count\{route="studio_capture",method="POST"\} 1001\n/);
 assert.match(out,/armap_http_requests_total\{route="other",method="GET",outcome="4xx"\} 8\n/);
 assert.match(out,/armap_http_requests_total\{route="studio_capture",method="other",outcome="4xx"\} 1\n/);
 const routeMethods=[...out.matchAll(/armap_http_duration_seconds_count\{route="([^"]+)",method="([^"]+)"\}/g)];
 assert.equal(routeMethods.length,12);
 assert.doesNotMatch(out,/PRIVATE|token=|after=|extra=|%2F/);
});

test('live HTTP handler counts every Studio operation, even when disabled or unauthenticated',async t=>{
 const operations=[
  ['tasks','GET','studio_tasks'],['tasks','POST','studio_tasks'],
  ['tasks/secret_task','DELETE','studio_tasks'],
  ['revisions','GET','studio_revisions'],['assignments','GET','studio_assignments'],['workers?after=secret_worker','GET','studio_workers'],
  ['tasks/secret_task/capture','POST','studio_capture'],
  ['review-queue','GET','studio_review_queue'],
  ['review-queue/secret_candidate/payload','GET','studio_review_payload'],
  ['review-queue/secret_candidate/quality','GET','studio_review_quality'],
 ];
 for(const enabled of [false,true]){
  const metrics=createMetrics({service:'api'}),never=async()=>assert.fail('disabled/unauthenticated must not reach handler');
  const server=createMapServer({db:{query:never},metrics,
   ...(enabled?{studioSubmit:never,studioTasks:never,studioReview:never,requestGuard:{peer(){},actor:never}}:{})});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
   const base='http://127.0.0.1:'+server.address().port+'/v1/spaces/secret_space/maps/secret_map/studio/';
   for(const [path,method] of operations){
    const res=await fetch(base+path,{method});assert.equal(res.status,enabled?401:404,path);await res.text();
   }
   const invalid=await fetch(base+'workers?after=secret_worker&token=secret_token');assert.equal(invalid.status,404);await invalid.text();
   const out=metrics.render();
   for(const [,method,route] of operations)assert.ok(out.includes('armap_http_requests_total{route="'+route+'",method="'+method+'",outcome="4xx"} 1\n'),route);
   assert.match(out,/armap_http_requests_total\{route="other",method="GET",outcome="4xx"\} 1\n/);
   assert.doesNotMatch(out,/secret_/);
  }finally{await new Promise(r=>{server.closeAllConnections();server.close(r)})}
 }
});
