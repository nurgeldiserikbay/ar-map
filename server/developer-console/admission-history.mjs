import {verifyControlLogin} from '../src/project-onboarding.mjs';
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const count=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const bad=()=>{throw Error('OVERVIEW_UNAVAILABLE')};
export async function readAdmissionHistory(db,body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==3||body.action!=='admission-history'||!id(body.projectId)||!Number.isInteger(body.hours)||body.hours<1||body.hours>168)throw Error('INVALID_CONTROL_REQUEST');
 await verifyControlLogin(db);
 let r;try{r=await db.query('SELECT ar_map.console_admission_history($1,$2) AS history',[body.projectId,body.hours])}catch{bad()}
 const v=r.rows?.[0]?.history;
 if(r.rows?.length!==1||!v||typeof v.installedAt!=='string'||typeof v.asOf!=='string'||!Array.isArray(v.items)||v.items.length>body.hours)bad();
 const installed=Date.parse(v.installedAt),asOf=Date.parse(v.asOf),end=Math.floor(asOf/3600000);
 if(!Number.isFinite(installed)||!Number.isFinite(asOf)||installed>asOf||end<0)bad();
 let prev=end-body.hours;
 const items=v.items.map(x=>{
  if(!x||![x.hour,x.read,x.write,x.upload].every(count))bad();
  const h=Number(x.hour);
  if(!Number.isSafeInteger(h)||h<=prev||h>end)bad();
  prev=h;return {hour:x.hour,read:x.read,write:x.write,upload:x.upload};
 });
 return {installedAt:new Date(installed).toISOString(),asOf:new Date(asOf).toISOString(),items};
}
