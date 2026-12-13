import {readFileSync,lstatSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const fail=()=>{throw Error('INVALID_SOAK_REPORT')};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const num=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const keys=['service','uptimeSeconds','httpActive','streamActive','dbActive','rssBytes','heapBytes','lifetimeEventLoopP99Seconds','pool'];
const median=a=>{const b=[...a].sort((x,y)=>x-y),i=Math.floor(b.length/2);return b.length%2?b[i]:(b[i-1]+b[i])/2;};
export function analyze(r){
 if(!exact(r,['schema','environment','commit','imageDigest','samples'])||r.schema!==1||r.environment!=='staging'||typeof r.commit!=='string'||!/^[a-f0-9]{40}$/.test(r.commit)||typeof r.imageDigest!=='string'||!/^sha256:[a-f0-9]{64}$/.test(r.imageDigest)||!Array.isArray(r.samples)||r.samples.length<2||r.samples.length>10000)fail();
 const series={api:[],identity:[]};let prev=-Infinity,maxGap=0,first;
 for(const entry of r.samples){
  if(!exact(entry,['collectedAt','samples'])||!stamp(entry.collectedAt)||!Array.isArray(entry.samples)||entry.samples.length!==2)fail();
  const t=Date.parse(entry.collectedAt);if(t<=prev)fail();if(Number.isFinite(prev))maxGap=Math.max(maxGap,(t-prev)/1000);else first=t;prev=t;
  const seen=new Set();
  for(const s of entry.samples){
   if(!exact(s,keys)||!['api','identity'].includes(s.service)||seen.has(s.service)||!num(s.uptimeSeconds)||!num(s.lifetimeEventLoopP99Seconds)||!['httpActive','streamActive','dbActive','rssBytes','heapBytes'].every(k=>integer(s[k]))||!exact(s.pool,['total','idle','waiting'])||!Object.values(s.pool).every(integer)||s.pool.idle>s.pool.total)fail();
   seen.add(s.service);series[s.service].push({t,...s});
  }
 }
 const durationSeconds=(prev-first)/1000, sufficient=durationSeconds>=3600&&maxGap<=120&&r.samples.length>=31;
 const services=Object.entries(series).map(([service,a])=>{
  const n=Math.max(1,Math.floor(a.length/5)),start=a.slice(0,n),end=a.slice(-n);
  const growth=k=>median(end.map(s=>s[k]))-median(start.map(s=>s[k]));
  let uptimeResets=0,longestWaitingSeconds=0,waitingRun=0;
  for(let i=1;i<a.length;i++){
   const gap=(a[i].t-a[i-1].t)/1000;
   if(a[i].uptimeSeconds<a[i-1].uptimeSeconds||Math.abs(a[i].uptimeSeconds-a[i-1].uptimeSeconds-gap)>Math.max(5,gap*.1))uptimeResets++;
   waitingRun=gap<=120&&a[i-1].pool.waiting>0&&a[i].pool.waiting>0?waitingRun+gap:0;
   longestWaitingSeconds=Math.max(longestWaitingSeconds,waitingRun);
  }
  const rssGrowthBytes=growth('rssBytes'),heapGrowthBytes=growth('heapBytes'),peakRssBytes=Math.max(...a.map(s=>s.rssBytes));
  const flags=[];
  if(uptimeResets)flags.push('UPTIME_DISCONTINUITY');
  if(peakRssBytes>384*1024*1024)flags.push('RSS_BUDGET_REVIEW');
  if(rssGrowthBytes>64*1024*1024)flags.push('RSS_GROWTH_REVIEW');
  if(heapGrowthBytes>32*1024*1024)flags.push('HEAP_GROWTH_REVIEW');
  if(longestWaitingSeconds>=60)flags.push('POOL_WAIT_REVIEW');
  if(a.some(s=>s.lifetimeEventLoopP99Seconds>.1))flags.push('LIFETIME_LOOP_DELAY_REVIEW');
  return {service,uptimeResets,peakRssBytes,rssGrowthBytes,heapGrowthBytes,longestWaitingSeconds,waitingSamples:a.filter(s=>s.pool.waiting>0).length,flags};
 });
 return {schema:1,durationSeconds,maxGapSeconds:maxGap,sampleCount:r.samples.length,sufficientCoverage:sufficient,services,reviewRequired:true};
}
export function main(args,env){
 try{if(env.AR_MAP_ENV!=='staging'||env.AR_MAP_SOAK_ANALYSIS!=='YES'||args.length!==1)fail();const s=lstatSync(args[0]);if(!s.isFile()||s.size>16777216)fail();const b=readFileSync(args[0]);if(b.length>16777216)fail();const r=analyze(JSON.parse(b.toString('utf8')));console.log(JSON.stringify(r));return r.sufficientCoverage&&r.services.every(s=>!s.flags.length)?0:2;}catch{console.error('INVALID_SOAK_REPORT');return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=main(process.argv.slice(2),process.env);
