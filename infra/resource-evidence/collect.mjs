import {pathToFileURL} from 'node:url';
import {readFileSync,lstatSync} from 'node:fs';
const gauges=['armap_uptime_seconds','armap_http_active','armap_stream_active','armap_db_active','armap_process_resident_bytes','armap_process_heap_used_bytes','armap_event_loop_delay_p99_seconds'];
const states=['total','idle','waiting'];
const fail=()=>{throw Error('INVALID_METRICS_SNAPSHOT')};
export function parseSnapshot(raw,service){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>262144||!['api','identity'].includes(service))fail();
 const values={},pool={};let identity=false;
 for(const line of raw.split(/\r?\n/)){
  if(!line||line.startsWith('#'))continue;
  const m=/^([A-Za-z_:][A-Za-z0-9_:]*)(\{[^{}]*\})? ([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)$/.exec(line);
  // Ignore unrelated metrics, but reject malformed lines for required families.
  const required=[...gauges,'armap_service_info','armap_db_pool_connections'].some(k=>line.startsWith(k+' ')||line.startsWith(k+'{')||line===k);
  if(!m){if(required)fail();continue;}
  const [,name,label,num]=m;
  if(!gauges.includes(name)&&!['armap_service_info','armap_db_pool_connections'].includes(name))continue;
  const n=Number(num);if(!Number.isFinite(n)||n<0)fail();
  if(name==='armap_service_info'){if(identity||label!=='{service="'+service+'"}'||n!==1)fail();identity=true;}
  else if(name==='armap_db_pool_connections'){
   const state=states.find(k=>label==='{state="'+k+'"}');
   if(!state||Object.hasOwn(pool,state)||!Number.isSafeInteger(n))fail();pool[state]=n;
  }else{
   if(label||Object.hasOwn(values,name))fail();
   if(['armap_http_active','armap_stream_active','armap_db_active','armap_process_resident_bytes','armap_process_heap_used_bytes'].includes(name)&&!Number.isSafeInteger(n))fail();
   values[name]=n;
  }
 }
 if(!identity||gauges.some(k=>!Object.hasOwn(values,k))||states.some(k=>!Object.hasOwn(pool,k))||pool.idle>pool.total)fail();
 return {service,uptimeSeconds:values.armap_uptime_seconds,httpActive:values.armap_http_active,streamActive:values.armap_stream_active,dbActive:values.armap_db_active,rssBytes:values.armap_process_resident_bytes,heapBytes:values.armap_process_heap_used_bytes,lifetimeEventLoopP99Seconds:values.armap_event_loop_delay_p99_seconds,pool};
}
export function readSnapshot(path,service){
 const s=lstatSync(path);if(!s.isFile()||s.size>262144)fail();
 const b=readFileSync(path);if(b.length>262144)fail();return parseSnapshot(b.toString('utf8'),service);
}
export function main(args,env){
 try{
  if(env.AR_MAP_ENV!=='staging'||env.AR_MAP_RESOURCE_EVIDENCE!=='YES'||args.length!==2)fail();
  console.log(JSON.stringify({schema:1,environment:'staging',processedAt:new Date().toISOString(),samples:[readSnapshot(args[0],'api'),readSnapshot(args[1],'identity')],manualVerificationRequired:true}));return 0;
 }catch{console.error('INVALID_METRICS_SNAPSHOT');return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=main(process.argv.slice(2),process.env);
