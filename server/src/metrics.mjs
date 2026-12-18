import {createServer} from 'node:http';
import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
const routes=['health','session','spaces','maps','members','drafts','head','review','publish','rollback','anchors','changes','stream','merges','exchange','studio_tasks','studio_assignments','studio_workers','studio_capture','studio_review_queue','studio_review_payload','studio_review_quality','studio_revisions','other'];
const methods=['GET','POST','PUT','PATCH','DELETE','other'];
const outcomes=['2xx','3xx','4xx','5xx','aborted','other'];
const terminal=['ACCESS_DENIED','RATE_LIMITED','UNAVAILABLE','INTEGRITY','REQUEST','NOT_FOUND','other'];
const limits=[.005,.01,.025,.05,.1,.25,.5,1,2.5,5,10,30];
const bounded=(x,allowed)=>allowed.includes(x)?x:'other';
function classify(url){
 if(typeof url!=='string'||url.length>1024)return 'other';
 if(url==='/healthz')return 'health';
 if(url==='/v1/session')return 'session';
 if(url==='/v1/session/exchange')return 'exchange';
 if(/^\/v1\/spaces(?:\/[A-Za-z0-9_-]{1,80})?$/.test(url))return 'spaces';
 const m=/^\/v1\/spaces\/[A-Za-z0-9_-]{1,80}\/(maps|members)(?:\/[A-Za-z0-9_-]{1,80})?$/.exec(url);
 if(m)return m[1];
 // Match the Studio HTTP route shapes, including the bounded worker cursor.
 // All identifiers and query values are discarded; never emit them as labels.
 const studio=/^\/v1\/spaces\/[A-Za-z0-9_-]{1,80}\/maps\/[A-Za-z0-9_-]{1,80}\/studio\/([^#]*)$/.exec(url);
 if(studio){
  const tail=studio[1];
  if(/^tasks\/[A-Za-z0-9_-]{1,80}\/capture$/.test(tail))return 'studio_capture';
  if(/^tasks(?:\/[A-Za-z0-9_-]{1,80})?$/.test(tail))return 'studio_tasks';
  if(tail==='assignments')return 'studio_assignments';
  if(tail==='revisions')return 'studio_revisions';
  if(/^workers(?:\?after=[A-Za-z0-9_-]{1,80})?$/.test(tail))return 'studio_workers';
  if(tail==='review-queue')return 'studio_review_queue';
  if(/^review-queue\/[A-Za-z0-9_-]{1,80}\/payload$/.test(tail))return 'studio_review_payload';
  if(/^review-queue\/[A-Za-z0-9_-]{1,80}\/quality$/.test(tail))return 'studio_review_quality';
  return 'other';
 }
 const r=/^\/v1\/spaces\/[A-Za-z0-9_-]{1,80}\/maps\/[A-Za-z0-9_-]{1,80}\/(drafts|head|review|publish|rollback|anchors|changes|stream|merges)(?:\/[A-Za-z0-9_-]{1,80})?(?:\?[^#]{0,256})?$/.exec(url);
 return r?r[1]:'other';
}
const labels=(r,m)=>'route="'+r+'",method="'+m+'"';
const number=x=>Number.isFinite(x)&&x>=0?x:0;
export function createMetrics({service,now=()=>performance.now()}={}){
 if(!['api','identity'].includes(service))throw Error('INVALID_METRICS_SERVICE');
 const http=new Map(),db={ok:0,error:0,active:0,count:0,sum:0,buckets:limits.map(()=>0)};
 const term=Object.fromEntries(terminal.map(k=>[k,0]));
 let active=0,streams=0;const start=now();
 function observe(h,seconds){h.count++;h.sum+=seconds;for(let i=0;i<limits.length;i++)if(seconds<=limits[i])h.buckets[i]++}
 function hist(lines,name,h,l=''){
  const prefix=l?l+',':'';
  for(let i=0;i<limits.length;i++)lines.push(name+'_bucket{'+prefix+'le="'+limits[i]+'"} '+h.buckets[i]);
  lines.push(name+'_bucket{'+prefix+'le="+Inf"} '+h.count,name+'_count'+(l?'{'+l+'}':'')+' '+h.count,name+'_sum'+(l?'{'+l+'}':'')+' '+h.sum);
 }
 return Object.freeze({
  request(req,res){
   const route=bounded(classify(req.url),routes),method=bounded(req.method,methods),key=route+':'+method,t=now();
   let h=http.get(key);if(!h){h={route,method,count:0,sum:0,buckets:limits.map(()=>0),outcomes:Object.fromEntries(outcomes.map(k=>[k,0]))};http.set(key,h)}
   active++;let done=false;
   const finish=()=>{
    if(done)return;done=true;active--;res.removeListener('finish',finish);res.removeListener('close',finish);
    const status=res.writableFinished?bounded(Math.floor(res.statusCode/100)+'xx',outcomes):'aborted';
    h.outcomes[status]++;observe(h,number((now()-t)/1000));
   };
   res.once('finish',finish);res.once('close',finish);
  },
  streamOpened(){streams++;let done=false;return()=>{if(!done){done=true;streams--}}},
  streamTerminal(code){term[bounded(code,terminal)]++},
  wrapDb(pool){
   return Object.freeze({async query(...args){
    const t=now();db.active++;try{const r=await pool.query(...args);db.ok++;return r}catch(e){db.error++;throw e}
    finally{db.active--;observe(db,number((now()-t)/1000))}
   }});
  },
  render({pool,delay}={}){
   const lines=['# TYPE armap_service_info gauge','armap_service_info{service="'+service+'"} 1','# TYPE armap_uptime_seconds gauge','armap_uptime_seconds '+number((now()-start)/1000),'# TYPE armap_http_active gauge','armap_http_active '+active,'# TYPE armap_stream_active gauge','armap_stream_active '+streams,'# TYPE armap_http_requests_total counter'];
   for(const h of http.values())for(const o of outcomes)lines.push('armap_http_requests_total{'+labels(h.route,h.method)+',outcome="'+o+'"} '+h.outcomes[o]);
   lines.push('# TYPE armap_http_duration_seconds histogram');
   for(const h of http.values())hist(lines,'armap_http_duration_seconds',h,labels(h.route,h.method));
   lines.push('# TYPE armap_stream_terminal_total counter');
   for(const k of terminal)lines.push('armap_stream_terminal_total{reason="'+k+'"} '+term[k]);
   lines.push('# TYPE armap_db_queries_total counter','armap_db_queries_total{outcome="ok"} '+db.ok,'armap_db_queries_total{outcome="error"} '+db.error,'# TYPE armap_db_active gauge','armap_db_active '+db.active,'# TYPE armap_db_duration_seconds histogram');
   hist(lines,'armap_db_duration_seconds',db);
   for(const [name,value] of [['total',pool?.totalCount],['idle',pool?.idleCount],['waiting',pool?.waitingCount]])lines.push('armap_db_pool_connections{state="'+name+'"} '+number(value));
   const memory=process.memoryUsage();
   lines.push('armap_process_resident_bytes '+memory.rss,'armap_process_heap_used_bytes '+memory.heapUsed,'armap_event_loop_delay_p99_seconds '+number(delay?.percentile(99)/1e9));
   return lines.join('\n')+'\n';
  }
 });
}
// Separate loopback listener, never expose through public API or trust forwarded IP.
export async function startMetricsListener({metrics,pool,port}){
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('INVALID_METRICS_PORT');
 const delay=monitorEventLoopDelay({resolution:20});delay.enable();
 const server=createServer((req,res)=>{
  if(req.method!=='GET'||req.url!=='/metrics'){res.writeHead(404,{'connection':'close'});res.end();return}
  const body=metrics.render({pool,delay});
  res.writeHead(200,{'content-type':'text/plain; version=0.0.4; charset=utf-8','cache-control':'no-store','connection':'close','content-length':Buffer.byteLength(body)});res.end(body);
 });
 server.maxConnections=8;server.headersTimeout=2000;server.requestTimeout=3000;server.setTimeout(3000,s=>s.destroy());
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)})}catch(e){delay.disable();throw e}
 return {async close(){delay.disable();server.closeAllConnections();await new Promise(r=>server.close(r))}};
}
