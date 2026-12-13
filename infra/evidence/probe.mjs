import {request} from 'node:http';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
const port=x=>typeof x==='string'&&/^[1-9][0-9]{3,4}$/.test(x)&&Number(x)>=1024&&Number(x)<=65535;
export function config(env){
 if(env.AR_MAP_ENV!=='staging'||env.AR_MAP_DISPOSABLE_PROBE!=='YES'||!port(env.API_LOOPBACK_PORT)||!port(env.IDENTITY_LOOPBACK_PORT)||env.API_LOOPBACK_PORT===env.IDENTITY_LOOPBACK_PORT)throw Error('INVALID_PROBE_CONFIG');
 return [Number(env.API_LOOPBACK_PORT),Number(env.IDENTITY_LOOPBACK_PORT)];
}
export function probe(p,route,{timeout=5000}={}){
 if(!Number.isInteger(p)||p<1024||p>65535||!['healthz','readyz'].includes(route)||!Number.isInteger(timeout)||timeout<1||timeout>5000)throw Error('INVALID_PROBE_CONFIG');
 return new Promise(resolve=>{
  const start=performance.now();let settled=false,timer,req;
  const done=(status,httpStatus=null)=>{if(settled)return;settled=true;clearTimeout(timer);resolve({status,httpStatus,durationMs:Math.round(performance.now()-start)});};
  req=request({hostname:'127.0.0.1',port:p,path:'/'+route,method:'GET',agent:false,headers:{connection:'close'}},res=>{
   const code=res.statusCode;let bytes=0;
   res.on('data',chunk=>{bytes+=chunk.length;if(bytes>4096){done('OVERSIZE',code);res.destroy();req.destroy();}});
   res.on('end',()=>done(code===200?'PASS':'HTTP_ERROR',code));
   res.on('error',()=>done('NETWORK_ERROR'));
   res.on('aborted',()=>done('NETWORK_ERROR'));
  });
  req.on('error',()=>done('NETWORK_ERROR'));
  timer=setTimeout(()=>{done('TIMEOUT');req.destroy();},timeout);
  req.end();
 });
}
export async function collect(env){
 const ports=config(env),checks=[],startedAt=new Date().toISOString();
 for(const [i,service] of ['api','identity'].entries())for(const route of ['healthz','readyz'])checks.push({service,route,...await probe(ports[i],route)});
 return {schema:1,environment:'staging',startedAt,endedAt:new Date().toISOString(),checks,allHttp200:checks.every(x=>x.status==='PASS'),manualVerificationRequired:true};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const result=await collect(process.env);console.log(JSON.stringify(result));process.exitCode=result.allHttp200?0:2;}catch{console.error('INVALID_PROBE_CONFIG');process.exitCode=1;}
}
