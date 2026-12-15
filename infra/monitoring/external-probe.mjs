// Run on an independent host. No bearer tokens, redirects, or insecure TLS.
import https from 'node:https';
import {isIP} from 'node:net';
const fail=()=>{throw Error('PROBE_FAILED')};
async function check(raw){
  if(typeof raw!=='string'||raw.length>300||/\s/.test(raw))fail();
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||!u.hostname.includes('.')||isIP(u.hostname)||u.hostname.endsWith('.localhost')||u.hostname.endsWith('.invalid'))fail();
  const target=new URL('/v1/spaces',u);
  await new Promise((resolve,reject)=>{
    let timer;
    const done=err=>{clearTimeout(timer);err?reject(err):resolve()};
    const req=https.request(target,{method:'POST',agent:false,rejectUnauthorized:true,minVersion:'TLSv1.2',headers:{'content-type':'application/json','content-length':2}},res=>{
      if(res.statusCode!==401||!/^application\/json(?:;|$)/i.test(res.headers['content-type']??'')){res.destroy();done(Error('PROBE_RESPONSE'));return}
      let size=0;const chunks=[];
      res.on('data',b=>{size+=b.length;if(size>4096){res.destroy();req.destroy(Error('PROBE_SIZE'))}else chunks.push(b)});
      res.on('error',done);
      res.on('end',()=>{try{if(!res.complete||JSON.parse(Buffer.concat(chunks)).code!=='AUTH_REQUIRED')fail();done()}catch(e){done(e)}});
    });
    req.on('error',done);
    timer=setTimeout(()=>req.destroy(Error('PROBE_TIMEOUT')),5000);
    req.end('{}');
  });
}
try{await check(process.env.AR_MAP_PROBE_ORIGIN);console.log('EXTERNAL_API_PROBE_OK')}catch{console.error('EXTERNAL_API_PROBE_FAILED');process.exitCode=1}
