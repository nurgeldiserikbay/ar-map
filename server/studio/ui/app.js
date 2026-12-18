import {revisionHistory} from './history-model.mjs';
import {prepareCloud,projectCloud,presets} from './landmark-view.mjs';
import {workerPage,qualityRows,headMetadata,rollbackReceipt} from './review-model.mjs';
const $=id=>document.getElementById(id);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
const value=k=>$(k).value.trim();
let scope=null,epoch=0,busy=false,preview=null,controller=null;
let workerNext=null,rollbackHead=null;
let cloud=null,view={yaw:presets.orbit[0],pitch:presets.orbit[1],zoom:1},drag=null;
function renderCloud(){if(!cloud)return;const canvas=$('preview'),ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);ctx.fillStyle='#78928f';ctx.font='12px system-ui';ctx.fillText('Orthographic · Y-up · '+view.zoom.toFixed(2)+'×',12,20);for(const p of projectCloud(cloud,{...view,width:w,height:h})){const hue=190-Math.max(-1,Math.min(1,p.height))*55;ctx.fillStyle='hsl('+hue+' 65% 40%)';ctx.beginPath();ctx.arc(p.x,p.y,2.5,0,Math.PI*2);ctx.fill()}}
function preset(name){[view.yaw,view.pitch]=presets[name];view.zoom=1;$('zoom').value='1';renderCloud()}
for(const name of Object.keys(presets))$('view-'+name).onclick=()=>preset(name);
$('zoom').oninput=()=>{view.zoom=Number($('zoom').value);renderCloud()};
const surface=$('preview');surface.addEventListener('pointerdown',e=>{if(!cloud||drag||e.button!==0)return;drag={id:e.pointerId,x:e.clientX,y:e.clientY};surface.setPointerCapture(e.pointerId)});surface.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;view.yaw=(view.yaw+(e.clientX-drag.x)*.012)%(Math.PI*2);view.pitch=Math.max(-Math.PI/2,Math.min(Math.PI/2,view.pitch+(e.clientY-drag.y)*.012));drag.x=e.clientX;drag.y=e.clientY;renderCloud()});for(const event of ['pointerup','pointercancel','lostpointercapture'])surface.addEventListener(event,e=>{if(drag?.id===e.pointerId)drag=null});
const note=s=>{$('notice').textContent=s};
function clearPreview(){preview=null;$('quality').hidden=true;$('quality-server').replaceChildren();$('quality-device').replaceChildren();$('quality-status').textContent='';cloud=null;drag=null;$('view-controls').hidden=true;$('preview').hidden=true;$('preview').getContext('2d').clearRect(0,0,800,360);$('stats').textContent='';$('preview-status').textContent='Select a candidate from the review queue.';$('accept').disabled=$('reject').disabled=true}
function invalidateRollback(){rollbackHead=null;$('rollback-submit').disabled=true;$('rollback-head').textContent='Refresh the current head before rollback.';$('rollback-target').value='';$('revision-options').replaceChildren(new Option('Load revision history first',''));$('revision-options').disabled=true;$('revision-status').textContent='';}
function disconnect(){epoch++;controller?.abort();scope=null;busy=false;$('token').value='';$('workspace').hidden=true;$('scope').textContent='Not connected. Token stays in memory.';workerNext=null;$('workers-next').disabled=true;$('workers-list').replaceChildren();$('assignee').value='';$('all-list').replaceChildren();$('mine-list').replaceChildren();$('queue-list').replaceChildren();$('publish-id').value='';$('rollback-target').value='';invalidateRollback();clearPreview();note('Disconnected.')}
$('disconnect').onclick=disconnect;
$('connect').onsubmit=e=>{
 e.preventDefault();const token=value('token'),space=value('space'),map=value('map');let u;
 try{u=new URL(value('origin'))}catch{note('Invalid API origin.');return}
 if(u.origin!==value('origin').replace(/\/$/,'')||u.username||u.password||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))||!/^[A-Za-z0-9_-]{43,128}$/.test(token)||!id(space)||!id(map)){note('Enter a trusted HTTPS or local origin, valid token and IDs.');return}
 if(!confirm('Send this session token only to '+u.origin+'?'))return;
 disconnect();scope={origin:u.origin,token,space,map,root:'/v1/spaces/'+space+'/maps/'+map};$('workspace').hidden=false;$('scope').textContent=u.origin+' · '+space+' / '+map;note('Workspace selected. Refresh the queue to check access.');
};
async function run(fn){if(!scope||busy)return;const s=scope,n=epoch;busy=true;controller=new AbortController();const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]);const current=()=>epoch===n&&scope===s;
 const request=async(path,method='GET',data)=>{const r=await fetch(s.origin+s.root+path,{method,headers:{authorization:'Bearer '+s.token,...(data===undefined?{}:{'content-type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data),credentials:'omit',cache:'no-store',redirect:'error',signal});if(!current())throw Error('Disconnected');if(!r.ok)throw Error('HTTP '+r.status+' — verify state before retrying writes.');return r};
 try{await fn(request,current,s); }catch(e){if(current())note(e.message?.startsWith('HTTP ')?e.message:'Request failed or result is unknown. Refresh state before retrying.')}finally{if(current()){busy=false;controller=null}}
}
async function loadWorkers(after){
 if(!scope||busy)return;workerNext=null;$('workers-next').disabled=true;$('workers-list').replaceChildren();
 await run(async(req,ok)=>{const r=await req('/studio/workers'+(after===null?'':'?after='+encodeURIComponent(after)));const page=workerPage(await r.json(),after);if(!ok())return;
 for(const w of page.workers){const row=document.createElement('div');row.className='record';const text=document.createElement('span');text.textContent=w.actorId+' · '+w.role;const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent='Select';b.onclick=()=>{$('assignee').value=w.actorId};row.append(text,b);$('workers-list').append(row)}
 if(!page.workers.length)$('workers-list').textContent='No eligible staff.';workerNext=page.next;$('workers-next').disabled=workerNext===null;note('Loaded '+page.workers.length+' eligible staff.');});
}
$('workers').onclick=()=>loadWorkers(null);$('workers-next').onclick=()=>{if(workerNext!==null)loadWorkers(workerNext)};
function renderMetrics(target,rows){for(const [name,value] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=value;$(target).append(dt,dd)}}
function generation(k){const x=value(k),n=Number(x);if(!/^\d+$/.test(x)||!Number.isSafeInteger(n)||n<0)throw Error('Invalid generation');return n}
function mutation(form,fn){$(form).onsubmit=e=>{e.preventDefault();if(busy||!scope)return;try{fn()}catch{note('Check the input fields.')}}}
mutation('assign',()=>{const taskId=value('task'),assigneeId=value('assignee'),frameId=value('frame'),baseRevision=value('revision')||null;const g=generation('generation');if(![taskId,assigneeId,frameId].every(id)||(baseRevision!==null&&!id(baseRevision)))throw Error();run(async(req,ok)=>{await req('/studio/tasks','POST',{taskId,assigneeId,frameId,baseRevision,generation:g});if(ok())note('Task assigned: '+taskId)})});
mutation('cancel',()=>{const t=value('cancel-id');if(!id(t))throw Error();if(confirm('Cancel task '+t+'?'))run(async(req,ok)=>{await req('/studio/tasks/'+t,'DELETE');if(ok())note('Cancellation recorded: '+t)})});
async function readList(mode){const target=$(mode==='owner'?'all-list':mode==='mine'?'mine-list':'queue-list');if(!scope||busy)return;target.replaceChildren();if(mode==='queue')clearPreview();await run(async(req,ok,s)=>{const r=await req('/studio/'+(mode==='owner'?'assignments':mode==='mine'?'tasks':'review-queue')),data=await r.json();if(!ok())return;if(!Array.isArray(data.tasks)||data.tasks.length>256)throw Error();for(const t of data.tasks){if(!id(t.taskId)||t.spaceId!==s.space||t.mapId!==s.map||typeof t.status!=='string'||(mode==='owner'&&!id(t.assigneeId)))throw Error();}for(const t of data.tasks){const row=document.createElement('div');row.className='record';const info=document.createElement('div');const title=document.createElement('strong');title.textContent=t.taskId;const sub=document.createElement('small');sub.textContent=t.status+' · generation '+t.generation+(mode==='owner'?' · '+t.assigneeId:'');info.append(title,sub);row.append(info);if(mode==='owner'&&['assigned','stale'].includes(t.status)){const b=document.createElement('button');b.className='secondary';b.textContent='Select to cancel';b.onclick=()=>{$('cancel-id').value=t.taskId;$('cancel-id').focus()};row.append(b)}if(mode==='queue'&&t.status==='quarantined'&&id(t.candidateId)){const b=document.createElement('button');b.className='secondary';b.textContent='Inspect';b.onclick=()=>inspect(t);row.append(b)}target.append(row)}if(!data.tasks.length)target.textContent='No records.';note('Loaded '+data.tasks.length+' records.')})}
$('all').onclick=()=>readList('owner');$('mine').onclick=()=>readList('mine');$('queue').onclick=()=>readList('queue');
async function inspect(t){if(busy||!scope)return;clearPreview();await run(async(req,ok,s)=>{
 const r=await req('/studio/review-queue/'+t.candidateId+'/payload');const size=Number(r.headers.get('content-length')),expected=r.headers.get('x-map-sha256');if(!Number.isInteger(size)||size<1||size>10485760||!/^[0-9a-f]{64}$/.test(expected??''))throw Error();
 const raw=await r.arrayBuffer();if(raw.byteLength!==size)throw Error();const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');if(actual!==expected)throw Error();
 const map=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));if(!ok())return;if(map.schema!==1||map.spaceId!==s.space||map.mapId!==s.map||map.frameId!==t.frameId||map.baseRevision!==t.baseRevision||!Array.isArray(map.landmarks)||map.landmarks.length<1||map.landmarks.length>10000)throw Error();
 const points=map.landmarks.map(p=>p.position);if(!points.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))throw Error();
 const prepared=prepareCloud(points);
 const qr=await req('/studio/review-queue/'+t.candidateId+'/quality');const quality=qualityRows(await qr.json(),expected,points.length,prepared.extents);if(!ok())return;
 renderMetrics('quality-server',quality.server);renderMetrics('quality-device',quality.device);$('quality').hidden=false;$('quality-status').textContent='Quality summary bound to verified map; device metrics remain unverified.';
 cloud=prepared;preset('orbit');$('view-controls').hidden=false;
 const canvas=$('preview');
 canvas.hidden=false;preview={candidateId:t.candidateId,baseRevision:t.baseRevision,generation:t.generation};$('preview-status').textContent='Verified bytes · '+t.candidateId;$('stats').textContent=points.length+' landmarks · extents X/Y/Z: '+cloud.extents.map(x=>x.toFixed(2)+' m').join(' / ');$('accept').disabled=$('reject').disabled=false;note('Map integrity verified; geometric quality still requires independent review.');
})}
function decide(accept){if(!preview||busy||!scope)return;const p=preview;if(!confirm((accept?'Accept':'Reject')+' candidate '+p.candidateId+'?'))return;run(async(req,ok)=>{await req('/review','POST',{candidateId:p.candidateId,accept});if(!ok())return;clearPreview();$('queue-list').replaceChildren();if(accept){$('publish-id').value=p.candidateId;$('publish-revision').value=p.baseRevision??'';$('publish-generation').value=p.generation}note(accept?'Accepted, not published. Refresh queue and verify head before publishing.':'Rejected. Refresh queue.')})}
$('accept').onclick=()=>decide(true);$('reject').onclick=()=>decide(false);
mutation('publish',()=>{const candidateId=value('publish-id'),expectedRevision=value('publish-revision')||null,expectedGeneration=generation('publish-generation');if(!id(candidateId)||(expectedRevision!==null&&!id(expectedRevision)))throw Error();if(confirm('Publish '+candidateId+' at expected generation '+expectedGeneration+'?')){invalidateRollback();run(async(req,ok)=>{const r=await req('/publish','POST',{candidateId,expectedRevision,expectedGeneration});const result=await r.json();if(ok()){note('Published revision '+result.revisionId+' · generation '+result.generation);$('publish-id').value=''}})}});
$('revision-options').onchange=()=>{$('rollback-target').value=$('revision-options').value};
$('load-history').onclick=()=>{
 if(!scope||busy)return;invalidateRollback();
 run(async(req,ok)=>{
  const r=await req('/studio/revisions'),history=revisionHistory(await r.json());
  if(!ok())return;
  if(!history.headRevision){$('rollback-head').textContent='No map published yet.';note('No map published yet.');return}
  $('rollback-head').textContent='Current revision '+history.headRevision+' · generation '+history.generation;
  const previous=history.revisions.slice(1),generation=Number(history.generation);
  const choices=$('revision-options');choices.replaceChildren(new Option('Choose a previous revision',''));
  for(const item of previous)choices.add(new Option(item.publishedAt+' · '+item.revisionId+' · '+item.mapSha256.slice(0,12),item.revisionId));
  const safe=Number.isSafeInteger(generation)&&generation<Number.MAX_SAFE_INTEGER;
  if(safe&&previous.length){rollbackHead={revisionId:history.headRevision,generation};choices.disabled=false;$('rollback-submit').disabled=false}
  $('revision-status').textContent=(safe?previous.length+' previous revisions on the current lineage.':'Generation exceeds safe rollback range.')+(history.truncated?' Showing the newest 512 revisions; older ancestors require a known ID.':'');
  note('Revision history loaded.');
 });
};
$('refresh-head').onclick=()=>{
 if(!scope||busy)return;invalidateRollback();
 run(async(req,ok)=>{
  const r=await req('/head');let head;
  try{head=headMetadata(r.headers)}finally{await r.body?.cancel()}
  if(!ok())return;
  rollbackHead=head;$('rollback-submit').disabled=false;
  $('rollback-head').textContent='Current revision '+head.revisionId+' · generation '+head.generation;
  note('Current head loaded. Rollback requires a known previous revision ID.');
 });
};
mutation('rollback',()=>{
 const targetRevision=value('rollback-target'),head=rollbackHead;
 if(!head){note('Refresh the current head before rollback.');return}
 if(!id(targetRevision)||targetRevision===head.revisionId){note('Enter a different, previously published revision ID.');return}
 if(!confirm('Roll back '+scope.space+' / '+scope.map+' from '+head.revisionId+' (generation '+head.generation+') to '+targetRevision+'? A new generation will be created and active captures may become stale.'))return;
 // Even an ambiguous response must not allow a retry with the old compare-and-swap.
 invalidateRollback();
 run(async(req,ok)=>{
  const r=await req('/rollback','POST',{targetRevision,expectedRevision:head.revisionId,expectedGeneration:head.generation});
  const result=rollbackReceipt(await r.json(),targetRevision,head.generation);
  if(!ok())return;
  $('rollback-target').value='';clearPreview();$('queue-list').replaceChildren();$('all-list').replaceChildren();$('mine-list').replaceChildren();$('publish-id').value='';
  note('Rolled back to revision '+result.revisionId+' · generation '+result.generation+'. Refresh assignments and current head.');
 });
});
window.addEventListener('pagehide',disconnect);
