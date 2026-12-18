// Shared small, pure wire validator (server and operator UI). Never expose SQL rows.
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const shape=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function timestamp(x){
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x))return false;
 const date=new Date(x);return Number.isFinite(date.getTime())&&date.toISOString()===x;
}
export function revisionHistory(x){
 const invalid=()=>{throw Error('Invalid revision history')};
 if(!shape(x,['headRevision','generation','revisions','truncated'])||!(x.headRevision===null||id(x.headRevision))||typeof x.generation!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(x.generation)||BigInt(x.generation)>9223372036854775807n||!Array.isArray(x.revisions)||x.revisions.length>512||typeof x.truncated!=='boolean')invalid();
 const items=x.revisions,seen=new Set();
 if(x.headRevision===null){if(x.generation!=='0'||items.length||x.truncated)invalid();return x}
 if(!items.length||BigInt(x.generation)<BigInt(items.length)||items[0]?.revisionId!==x.headRevision)invalid();
 for(let i=0;i<items.length;i++){
  const r=items[i];
  if(!shape(r,['revisionId','parentRevision','publishedAt','mapSha256'])||!id(r.revisionId)||!(r.parentRevision===null||id(r.parentRevision))||seen.has(r.revisionId)||!timestamp(r.publishedAt)||typeof r.mapSha256!=='string'||!/^[0-9a-f]{64}$/.test(r.mapSha256))invalid();
  if(i&&items[i-1].parentRevision!==r.revisionId)invalid();
  seen.add(r.revisionId);
 }
 const last=items.at(-1);
 if(x.truncated?(items.length!==512||last.parentRevision===null||seen.has(last.parentRevision)||BigInt(x.generation)<=BigInt(items.length)):last.parentRevision!==null)invalid();
 return x;
}
