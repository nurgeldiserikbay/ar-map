// Linux cgroup v2 resource evidence for disposable local containers only.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

const services=['api','identity','db','gateway'];
function docker(args){
 return execFileSync('docker',['--context','default',...args],{encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']}).trim();
}
function integer(raw){
 assert.match(raw,/^\d+$/);
 const n=Number(raw);
 assert.ok(Number.isSafeInteger(n)&&n>=0);
 return n;
}
function counters(raw){
 const result=Object.create(null);
 for(const line of raw.split('\n')){
  const [key,value,...extra]=line.trim().split(/\s+/);
  assert.ok(key&&value&&!extra.length&&!Object.hasOwn(result,key));
  result[key]=integer(value);
 }
 return result;
}
export function readResources(project){
 assert.equal(process.env.AR_MAP_LOCAL_SYNTHETIC_ONLY,'YES');
 assert.match(project,/^armap-local-[a-f0-9]{12}$/);
 const result={};
 for(const service of services){
  const name=project+'-'+service+'-1';
  const inspect=JSON.parse(docker(['inspect','--format','{"id":{{json .Id}},"running":{{json .State.Running}},"oomKilled":{{json .State.OOMKilled}},"restarts":{{json .RestartCount}},"limit":{{json .HostConfig.Memory}}}',name]));
  assert.equal(inspect.running,true);
  assert.equal(inspect.oomKilled,false);
  const raw=docker(['exec',name,'sh','-ec','cat /sys/fs/cgroup/memory.current; cat /sys/fs/cgroup/memory.max; cat /sys/fs/cgroup/memory.events']);
  const [current,max,...eventLines]=raw.split('\n');
  const events=counters(eventLines.join('\n'));
  assert.ok(Object.hasOwn(events,'oom')&&Object.hasOwn(events,'oom_kill'));
  const bytes=integer(current),limitBytes=max==='max'?null:integer(max);
  assert.ok(bytes>0);
  if(inspect.limit>0)assert.equal(limitBytes,inspect.limit);
  if(limitBytes!==null)assert.ok(bytes<=limitBytes);
  result[service]={id:inspect.id,restarts:inspect.restarts,bytes,limitBytes,oom:events.oom,oomKill:events.oom_kill};
 }
 return result;
}
export function verifyResources(initial,sample){
 for(const service of services){
  const a=initial[service],b=sample[service];
  assert.equal(b.id,a.id);
  assert.equal(b.restarts,a.restarts);
  assert.equal(b.limitBytes,a.limitBytes);
  assert.equal(b.oom,a.oom);
  assert.equal(b.oomKill,a.oomKill);
 }
}
export function publicResources(sample){
 return Object.fromEntries(services.map(s=>{
  const {bytes,limitBytes,oom,oomKill,restarts}=sample[s];
  return [s,{bytes,limitBytes,oom,oomKill,restarts}];
 }));
}
export function summarizeResources(samples){
 assert.ok(samples.length>=2);
 for(const sample of samples)verifyResources(samples[0],sample);
 return Object.fromEntries(services.map(s=>{
  const first=samples[0][s].bytes,last=samples.at(-1)[s].bytes;
  return [s,{initialBytes:first,finalBytes:last,deltaBytes:last-first,peakSampleBytes:Math.max(...samples.map(x=>x[s].bytes)),limitBytes:samples[0][s].limitBytes}];
 }));
}
