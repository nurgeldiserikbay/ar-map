import {readFileSync,lstatSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export const gates=Object.freeze(Array.from({length:10},(_,i)=>'A'+(i+1)));
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>record(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const matches=(x,re)=>typeof x==='string'&&re.test(x);
const ref=x=>matches(x,/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/);
const utc=x=>matches(x,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
export function validateReport(r){
 const invalid=()=>{throw new Error('INVALID_REPORT');};
 if(!exact(r,['schema','environment','commit','imageDigest','startedAt','endedAt','reviewerRef','gates'])||r.schema!==1||r.environment!=='staging'||!matches(r.commit,/^[a-f0-9]{40}$/)||!matches(r.imageDigest,/^sha256:[a-f0-9]{64}$/)||!utc(r.startedAt)||!utc(r.endedAt)||r.startedAt>r.endedAt||!ref(r.reviewerRef)||!Array.isArray(r.gates)||r.gates.length!==gates.length)invalid();
 const seen=new Set(),pending=[];
 for(const g of r.gates){
  if(!exact(g,['id','status','evidenceRefs','reasonCode'])||!gates.includes(g.id)||seen.has(g.id)||!['PASS','FAIL','NOT_RUN','BLOCKED'].includes(g.status)||!Array.isArray(g.evidenceRefs)||g.evidenceRefs.length>20||!g.evidenceRefs.every(ref)||new Set(g.evidenceRefs).size!==g.evidenceRefs.length)invalid();
  seen.add(g.id);
  if(g.status==='PASS'){if(!g.evidenceRefs.length||g.reasonCode!==null)invalid();}
  else{if(!ref(g.reasonCode))invalid();pending.push(g.id);}
 }
 return {structurallyComplete:pending.length===0,pending:gates.filter(g=>pending.includes(g)),manualVerificationRequired:true};
}
export function main(args){
 try{
  if(args.length!==1)throw new Error();
  const s=lstatSync(args[0]);if(!s.isFile()||s.size>65536)throw new Error();
  const data=readFileSync(args[0]);if(data.length>65536)throw new Error();
  const result=validateReport(JSON.parse(data.toString('utf8')));
  console.log(JSON.stringify(result));return result.structurallyComplete?0:2;
 }catch{console.error('INVALID_REPORT');return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=main(process.argv.slice(2));
