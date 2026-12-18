// Disposable CI HTTPS client: explicit CA, hostname checks, pinned runner IPs.
import assert from 'node:assert/strict';
import {request as httpsRequest} from 'node:https';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {MAX_STUDIO_UPLOAD_BYTES} from '../../server/studio/upload.mjs';

export async function createGatewayTransport(dir){
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
 assert.equal(process.env.AR_MAP_ENV,'staging');
 const [ca,cert,key]=await Promise.all(['ca.crt','client.crt','client.key'].map(name=>readFile(join(dir,name))));
 return async (raw,options={},certificate=true)=>{
  const url=new URL(raw);
  const identity=url.origin==='https://identity.armap.test:18444';
  assert.ok(identity||url.origin==='https://api.armap.test:18443');
  assert.ok(!url.username&&!url.password&&!url.hash&&url.pathname.startsWith('/v1/'));
  // Resolve only the exact two names; SNI and certificate hostname verification still use the DNS name.
  const address=identity?'10.253.254.1':'127.0.0.1';
  const lookup=(host,opts,cb)=>{
   if(host!==url.hostname){cb(Error('UNEXPECTED_HOST'));return}
   if(opts.all)cb(null,[{address,family:4}]);else cb(null,address,4);
  };
  const body=options.body===undefined?undefined:Buffer.from(options.body);
  const headers={...options.headers,...(body===undefined?{}:{'content-length':body.length})};
  return await new Promise((resolve,reject)=>{
   const req=httpsRequest(url,{method:options.method??'GET',headers,signal:options.signal??AbortSignal.timeout(10000),
    agent:false,ca,rejectUnauthorized:true,minVersion:'TLSv1.2',lookup,...(identity&&certificate?{cert,key}:{})},res=>{
    const chunks=[];let bytes=0;
    res.on('data',chunk=>{bytes+=chunk.length;if(bytes>MAX_STUDIO_UPLOAD_BYTES){req.destroy(Error('RESPONSE_TOO_LARGE'));return}chunks.push(chunk)});
    res.on('aborted',()=>reject(Error('RESPONSE_ABORTED')));
    res.on('error',reject);
    res.on('end',()=>{
     try{
      assert.ok(res.complete);
      const status=res.statusCode;
      resolve(new Response([204,304].includes(status)?null:Buffer.concat(chunks),{status,headers:res.headers}));
     }catch(e){reject(e)}
    });
   });
   req.on('error',reject);
   req.end(body);
  });
 };
}
