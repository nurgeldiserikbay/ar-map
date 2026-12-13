import {readFileSync,lstatSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const fail=()=>{throw Error('INVALID_EVIDENCE_BUNDLE')};
const exact=(o,k)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const str=(x,re)=>typeof x==='string'&&re.test(x);
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const count=x=>Number.isSafeInteger(x)&&x>=0;
const positive=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const kinds=['probe','load','soak'];
function probe(r){
 if(!r||r.schema!==1||r.environment!=='staging'||r.manualVerificationRequired!==true||!Array.isArray(r.checks)||r.checks.length!==4||!time(r.startedAt)||!time(r.endedAt)||r.startedAt>r.endedAt)fail();
 const seen=new Set();
 for(const c of r.checks){if(!c||!['api','identity'].includes(c.service)||!['healthz','readyz'].includes(c.route)||!['PASS','HTTP_ERROR','OVERSIZE','NETWORK_ERROR','TIMEOUT'].includes(c.status)||!positive(c.durationMs)||!(c.httpStatus===null||Number.isInteger(c.httpStatus)&&c.httpStatus>=100&&c.httpStatus<=599)||c.status==='PASS'&&c.httpStatus!==200)fail();const k=c.service+'/'+c.route;if(seen.has(k))fail();seen.add(k);}
 const ok=r.checks.every(c=>c.status==='PASS');if(r.allHttp200!==ok)fail();return ok?'CLEAR':'REVIEW';
}
function load(r){
 if(!r||r.schema!==1||r.mode!=='loopback-read-only'||!['targetRate','durationSeconds','scheduled','launched','dropped','success','failed'].every(k=>count(r[k]))||r.targetRate<1||r.targetRate>500||r.durationSeconds<1||r.durationSeconds>120||r.scheduled!==r.targetRate*r.durationSeconds||r.scheduled!==r.launched+r.dropped||r.launched!==r.success+r.failed||!r.statuses||typeof r.statuses!=='object'||Array.isArray(r.statuses)||Object.keys(r.statuses).length>510||!Object.entries(r.statuses).every(([k,v])=>/^(?:[1-5][0-9]{2}|network|timeout|oversize|context-mismatch)$/.test(k)&&count(v))||Object.values(r.statuses).reduce((a,b)=>a+b,0)!==r.launched||(r.statuses['200']??0)!==r.success||!r.latencySuccess||r.latencySuccess.count!==r.success)fail();
 const p=r.latencySuccess.p95Ms;if(r.success?!positive(p):p!==null)fail();
 return r.failed===0&&r.dropped===0&&r.success>0&&p<=500?'CLEAR':'REVIEW';
}
function soak(r){
 if(!r||r.schema!==1||r.reviewRequired!==true||!positive(r.durationSeconds)||!positive(r.maxGapSeconds)||!count(r.sampleCount)||r.sampleCount<2||r.sampleCount>10000||typeof r.sufficientCoverage!=='boolean'||!Array.isArray(r.services)||r.services.length!==2)fail();
 const seen=new Set();for(const s of r.services){if(!s||!['api','identity'].includes(s.service)||seen.has(s.service)||!Array.isArray(s.flags)||s.flags.length>6||!s.flags.every(f=>['UPTIME_DISCONTINUITY','RSS_BUDGET_REVIEW','RSS_GROWTH_REVIEW','HEAP_GROWTH_REVIEW','POOL_WAIT_REVIEW','LIFETIME_LOOP_DELAY_REVIEW'].includes(f))||!count(s.uptimeResets)||!positive(s.peakRssBytes)||!Number.isFinite(s.rssGrowthBytes)||!Number.isFinite(s.heapGrowthBytes)||!positive(s.longestWaitingSeconds))fail();seen.add(s.service);
 if((s.uptimeResets>0&&!s.flags.includes('UPTIME_DISCONTINUITY'))||(s.peakRssBytes>384*1024*1024&&!s.flags.includes('RSS_BUDGET_REVIEW'))||(s.rssGrowthBytes>64*1024*1024&&!s.flags.includes('RSS_GROWTH_REVIEW'))||(s.heapGrowthBytes>32*1024*1024&&!s.flags.includes('HEAP_GROWTH_REVIEW'))||(s.longestWaitingSeconds>=60&&!s.flags.includes('POOL_WAIT_REVIEW')))fail();}
 const coverage=r.durationSeconds>=3600&&r.maxGapSeconds<=120&&r.sampleCount>=31;if(coverage!==r.sufficientCoverage)fail();return coverage&&r.services.every(s=>s.flags.length===0)?'CLEAR':'REVIEW';
}
const handlers={probe,load,soak};
export function summarize(b){
 if(!exact(b,['schema','environment','commit','imageDigest','startedAt','endedAt','evidence'])||b.schema!==1||b.environment!=='staging'||!str(b.commit,/^[a-f0-9]{40}$/)||!str(b.imageDigest,/^sha256:[a-f0-9]{64}$/)||!time(b.startedAt)||!time(b.endedAt)||b.startedAt>b.endedAt||!Array.isArray(b.evidence)||b.evidence.length>3)fail();
 const seen=new Map();
 for(const e of b.evidence){if(!exact(e,['kind','commit','imageDigest','collectedAt','artifactRef','result'])||!kinds.includes(e.kind)||seen.has(e.kind)||e.commit!==b.commit||e.imageDigest!==b.imageDigest||!time(e.collectedAt)||e.collectedAt<b.startedAt||e.collectedAt>b.endedAt||!str(e.artifactRef,/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/))fail();
 if(e.kind==='probe'&&(!e.result||e.result.startedAt<b.startedAt||e.result.endedAt>e.collectedAt))fail();
 seen.set(e.kind,handlers[e.kind](e.result));}
 return {schema:1,commit:b.commit,imageDigest:b.imageDigest,sections:kinds.map(kind=>({kind,status:seen.get(kind)??'NOT_RUN'})),manualVerificationRequired:true,releaseAuthorized:false};
}
export function main(args,env){try{if(env.AR_MAP_ENV!=='staging'||env.AR_MAP_EVIDENCE_SUMMARY!=='YES'||args.length!==1)fail();const s=lstatSync(args[0]);if(!s.isFile()||s.size>1048576)fail();const b=readFileSync(args[0]);if(b.length>1048576)fail();const r=summarize(JSON.parse(b.toString('utf8')));console.log(JSON.stringify(r));return r.sections.every(s=>s.status==='CLEAR')?0:2;}catch{console.error('INVALID_EVIDENCE_BUNDLE');return 1;}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=main(process.argv.slice(2),process.env);
