'use strict';
const $=id=>document.getElementById(id);
let token='',busy=false;
const actions=[...document.querySelectorAll('form button')];
function status(text){$('notice').textContent=text;const li=document.createElement('li');li.textContent=new Date().toLocaleTimeString()+' · '+text;$('history').prepend(li);while($('history').children.length>20)$('history').lastElementChild.remove()}
$('unlock').addEventListener('click',()=>{const v=$('token').value.trim();$('token').value='';if(!/^[A-Za-z0-9_-]{43}$/.test(v)){token='';$('access-status').textContent='Invalid token format.';return}token=v;$('access-status').textContent='Token set in memory for this page.'});
$('lock').addEventListener('click',()=>{token='';$('token').value='';$('issuer-output').value='';$('access-status').textContent='Token cleared.'});
async function send(path,body){
 if(busy)return null;if(!token){status('Set the operator token first.');return null}
 busy=true;actions.forEach(b=>b.disabled=true);
 try{
  const r=await fetch(path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
  const result=await r.json();if(!r.ok){status('Request rejected: '+(typeof result.code==='string'?result.code:'UNKNOWN'));return null}
  return result;
 }catch{status('Connection failed or outcome unknown. Verify before retrying.');return null}
 finally{busy=false;actions.forEach(b=>b.disabled=false)}
}
async function control(body){const r=await send('/api/control',body);if(r?.status==='applied')status('Applied: '+r.action)}
$('project-form').addEventListener('submit',e=>{e.preventDefault();control({action:'project-create',projectId:$('project').value})});
$('project-revoke').addEventListener('click',()=>{if(!$('project').reportValidity())return;const p=$('project').value,c=prompt('Type the exact project ID to confirm permanent revocation:');if(c===p)control({action:'project-revoke',projectId:p,confirm:c})});
$('actor-form').addEventListener('submit',e=>{e.preventDefault();const p=$('policy').value;control({action:e.submitter?.value||'actor-create',projectId:$('actor-project').value,actorId:$('actor').value,childMode:p==='child',adultWriteConsent:p==='adult-write'})});
$('actor-revoke').addEventListener('click',()=>{if(!$('actor-project').reportValidity()||!$('actor').reportValidity())return;const projectId=$('actor-project').value,actorId=$('actor').value,c=prompt('Type projectId/actorId to confirm permanent revocation:');if(c===projectId+'/'+actorId)control({action:'actor-revoke',projectId,actorId,confirm:c})});
$('issuer-form').addEventListener('submit',async e=>{e.preventDefault();$('issuer-output').value='';const r=await send('/api/issuer',{projectId:$('issuer-project').value,issuer:$('issuer-name').value,kid:$('kid').value,publicKeyPem:$('public-key').value});if(r?.entry){$('issuer-output').value=JSON.stringify([r.entry],null,2);status('Public issuer validated; not deployed.')}});

let projectNext=null,auditNext=null,auditScope=null;
function renderRows(target,items,describe){$(target).replaceChildren();if(!items.length){const p=document.createElement('p');p.textContent='No records.';$(target).append(p);return}const list=document.createElement('ul');for(const item of items){const li=document.createElement('li');li.textContent=describe(item);list.append(li)}$(target).append(list)}
async function projects(after){const r=await send('/api/overview',{action:'projects',after,limit:20});if(!r){$('project-rows').replaceChildren();projectNext=null;$('more-projects').disabled=true;return}renderRows('project-rows',r.items,x=>x.projectId+' · '+(x.revoked?'Revoked':'Active')+' · '+x.activeSpaces+' active spaces · '+x.lifetimeSlots+'/'+x.slotLimit+' lifetime slots');projectNext=r.next;$('more-projects').disabled=!projectNext}
async function audit(before){const projectId=$('audit-project').value;if(before!==null&&projectId!==auditScope){status('Project changed. Load history again.');return}const r=await send('/api/overview',{action:'activity',projectId,before,limit:20});if(!r){$('audit-rows').replaceChildren();auditNext=null;$('more-audit').disabled=true;return}auditScope=projectId;renderRows('audit-rows',r.items,x=>new Date(x.occurredAt).toLocaleString()+' · '+x.action);auditNext=r.next;$('more-audit').disabled=!auditNext}
$('refresh-projects').addEventListener('click',()=>projects(null));
$('more-projects').addEventListener('click',()=>{if(projectNext)projects(projectNext)});
$('refresh-audit').addEventListener('click',()=>audit(null));
$('more-audit').addEventListener('click',()=>{if(auditNext)audit(auditNext)});
$('lock').addEventListener('click',()=>{for(const id of ['project-rows','audit-rows'])$(id).replaceChildren();projectNext=auditNext=auditScope=null;$('more-projects').disabled=$('more-audit').disabled=true});

$('refresh-usage').addEventListener('click',async()=>{
 if(busy)return;
 const projectId=$('usage-project').value,r=await send('/api/overview',{action:'usage',projectId});
 $('usage-rows').replaceChildren();if(!r)return;
 const p=document.createElement('p');p.textContent='UTC minute starting '+new Date(Number(r.windowMinute)*60000).toISOString()+' · '+projectId;$('usage-rows').append(p);
 const ul=document.createElement('ul');
 for(const [k,v] of Object.entries(r.admitted)){const li=document.createElement('li');li.textContent=k+' admissions: '+v;ul.append(li)}
 for(const q of r.quotas){const li=document.createElement('li');li.textContent=q.kind+': '+q.used+' / '+q.limit;ul.append(li)}
 if(!r.quotas.length){const li=document.createElement('li');li.textContent='No allocated project quota rows.';ul.append(li)}
 $('usage-rows').append(ul);
});
$('lock').addEventListener('click',()=>$('usage-rows').replaceChildren());

$('quota-form').addEventListener('submit',async e=>{
 e.preventDefault();
 const projectId=$('quota-project').value,kind=$('quota-kind').value,expected=$('quota-expected').value,newLimit=$('quota-new').value;
 const confirm=prompt('Type '+projectId+'/'+kind+' to confirm the quota change:');if(confirm!==projectId+'/'+kind)return;
 const r=await send('/api/quota',{projectId,kind,expected,newLimit,confirm});if(r){$('quota-expected').value=r.limit;status(r.changed?'Quota changed. Refresh usage.':'Quota unchanged.')}
});
$('quota-history').addEventListener('click',async()=>{
 if(busy)return;const r=await send('/api/overview',{action:'quota-history',projectId:$('quota-project').value,before:null,limit:20});
 $('quota-history-rows').replaceChildren();if(r)renderRows('quota-history-rows',r.items,x=>new Date(x.occurredAt).toLocaleString()+' · '+x.kind+': '+x.oldLimit+' → '+x.newLimit+' (used '+x.usedAtChange+')');
});
$('lock').addEventListener('click',()=>$('quota-history-rows').replaceChildren());

$('refresh-admission-history').addEventListener('click',async()=>{
 if(busy)return;
 const projectId=$('history-project').value,hours=Number($('history-range').value);
 const r=await send('/api/overview',{action:'admission-history',projectId,hours});
 const root=$('admission-history-rows');root.replaceChildren();if(!r||!token)return;
 const p=document.createElement('p');p.textContent=projectId+' · installed '+r.installedAt+' · snapshot '+r.asOf;root.append(p);
 if(!r.items.length){const note=document.createElement('p');note.textContent='No observed hours in range.';root.append(note);return}
 const table=document.createElement('table');table.className='history-table';
 const head=table.createTHead().insertRow();for(const name of ['UTC hour','Read','Write','Upload']){const cell=document.createElement('th');cell.scope='col';cell.textContent=name;head.append(cell)}
 const tbody=table.createTBody();
 for(const x of r.items){const row=tbody.insertRow();for(const v of [new Date(Number(x.hour)*3600000).toISOString().slice(0,13)+':00Z',x.read,x.write,x.upload])row.insertCell().textContent=v}
 root.append(table);
});
$('lock').addEventListener('click',()=>$('admission-history-rows').replaceChildren());
