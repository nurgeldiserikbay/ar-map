// CI fixture instrumentation only. Never return or retain SQL text, parameters, tokens or errors.
import {performance} from 'node:perf_hooks';
const names=['admission','headBody','headMetadata','feed','other'];
const queryKind=sql=>{
 if(typeof sql!=='string')return 'other';
 if(sql.startsWith('SELECT ar_map.admit_request('))return 'admission';
 if(sql.startsWith('SELECT * FROM ar_map.read_published_map('))return 'headBody';
 if(sql.startsWith('SELECT * FROM ar_map.published_blob_metadata('))return 'headMetadata';
 if(sql.startsWith('SELECT ar_map.read_spatial_feed('))return 'feed';
 return 'other';
};
const ms=x=>Math.round(Math.max(0,x)*100)/100;
function summary(values){
 const a=values.slice().sort((x,y)=>x-y),q=p=>a.length?ms(a[Math.ceil(p*a.length)-1]):null;
 return {samples:a.length,p50Ms:q(.5),p95Ms:q(.95),p99Ms:q(.99),maxMs:a.length?ms(a.at(-1)):null};
}
export function loopDelaySummary(hist){
 const count=Number(hist.count);
 if(!count)return {samples:0,p95Ms:null,p99Ms:null,maxMs:null};
 return {samples:count,p95Ms:ms(hist.percentile(95)/1e6),p99Ms:ms(hist.percentile(99)/1e6),maxMs:ms(hist.max/1e6)};
}
const fresh=()=>({attempted:0,ok:0,errors:0,acquireErrors:0,omitted:0,acquire:[],execute:[],total:[]});
export function createProcessLoadDiagnostics(pool,{now=()=>performance.now(),maxSamples=4096}={}){
 if(!Number.isSafeInteger(maxSamples)||maxSamples<1||maxSamples>4096)throw Error('INVALID_SAMPLE_LIMIT');
 let rows=Object.fromEntries(names.map(n=>[n,fresh()])),peakWaiting=0,active=0,peakActive=0,samples=0;
 const poolWait=()=>{peakWaiting=Math.max(peakWaiting,pool.waitingCount??0)};
 const db=Object.freeze({async query(sql,...args){
  const stats=rows[queryKind(sql)],start=now();
  stats.attempted++;active++;peakActive=Math.max(peakActive,active);
  let client,got,err;
  try{
   const connection=pool.connect();poolWait();
   client=await connection;got=now();poolWait();
   const result=await client.query(sql,...args);
   stats.ok++;return result;
  }catch(e){err=e;stats.errors++;if(!client)stats.acquireErrors++;throw e}
  finally{
   const done=now();
   try{if(client)client.release(err)}
   finally{
    active--;
    if(samples<maxSamples){
     samples++;
     stats.acquire.push((got??done)-start);
     if(got!==undefined)stats.execute.push(done-got);
     stats.total.push(done-start);
    }else stats.omitted++;
   }
  }
 }});
 return Object.freeze({db,snapshotAndReset(){
  // Parent requests this only between phases, after all responses have drained.
  if(active!==0)throw Error('LOAD_DIAGNOSTICS_NOT_DRAINED');
  const queries=Object.fromEntries(names.map(n=>{const {acquire,execute,total,...counts}=rows[n];return [n,{...counts,acquire:summary(acquire),execute:summary(execute),total:summary(total)}]}));
  const result={queries,peakPoolWaiting:peakWaiting,peakQueryActive:peakActive,pool:{total:pool.totalCount??0,idle:pool.idleCount??0,waiting:pool.waitingCount??0}};
  rows=Object.fromEntries(names.map(n=>[n,fresh()]));peakWaiting=0;peakActive=0;samples=0;
  return result;
 }});
}
