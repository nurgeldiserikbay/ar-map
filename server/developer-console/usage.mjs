import {verifyControlLogin} from '../src/project-onboarding.mjs';
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const count=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const kinds=['project_spaces','project_candidate_bytes','project_anchor_count'];
export async function readUsage(db,body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==2||body.action!=='usage'||!id(body.projectId))throw Error('INVALID_CONTROL_REQUEST');
 await verifyControlLogin(db);
 let r;try{r=await db.query('SELECT * FROM ar_map.console_project_usage($1)',[body.projectId])}catch{throw Error('OVERVIEW_UNAVAILABLE')}
 const a=r.rows?.[0];if(r.rows?.length!==1||![a.window_minute,a.read_count,a.write_count,a.upload_count].every(count)||!Array.isArray(a.quotas)||a.quotas.length>3)throw Error('OVERVIEW_UNAVAILABLE');
 const seen=new Set(),quotas=a.quotas.map(q=>{
  if(!q||!kinds.includes(q.kind)||seen.has(q.kind)||!count(q.used)||!count(q.limit))throw Error('OVERVIEW_UNAVAILABLE');
  seen.add(q.kind);return {kind:q.kind,used:q.used,limit:q.limit};
 });
 return {windowMinute:a.window_minute,admitted:{read:a.read_count,write:a.write_count,upload:a.upload_count},quotas};
}
