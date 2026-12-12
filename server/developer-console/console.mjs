import {createServer} from 'node:http';
import {timingSafeEqual,createPublicKey} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parseStrictJson} from '../src/ingestion.mjs';
import {controlOperation} from '../src/project-onboarding.mjs';
const types={'/':'text/html; charset=utf-8','/app.js':'text/javascript; charset=utf-8','/style.css':'text/css; charset=utf-8'};
const assets={'/':'index.html','/app.js':'app.js','/style.css':'style.css'};
const safeErrors=new Set(['INVALID_CONTROL_REQUEST','UNSAFE_CONTROL_LOGIN','CONTROL_CONFLICT','CONTROL_DENIED','CONTROL_RETRYABLE','CONTROL_FAILED','INVALID_ISSUER','OVERVIEW_UNAVAILABLE']);
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
function issuerEntry(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==4||![x.projectId,x.issuer,x.kid].every(id)||typeof x.publicKeyPem!=='string'||x.publicKeyPem.length>2048||!x.publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----'))throw Error('INVALID_ISSUER');
 try{const key=createPublicKey(x.publicKeyPem);if(key.asymmetricKeyType!=='ed25519')throw Error();return {projectId:x.projectId,issuer:x.issuer,kid:x.kid,publicKeyPem:key.export({type:'spki',format:'pem'})}}catch{throw Error('INVALID_ISSUER')}
}
const reply=(res,status,value)=>{const bytes=Buffer.from(JSON.stringify(value));res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':bytes.length});res.end(bytes)};
async function readJson(req){
 if(req.headers['content-type']!=='application/json'||req.headers['content-encoding'])throw Error('INVALID_CONTROL_REQUEST');
 const len=req.headers['content-length'];
 if(len!==undefined&&(!/^\d{1,5}$/.test(len)||Number(len)>4096))throw Error('INVALID_CONTROL_REQUEST');
 let n=0;const chunks=[];const timer=setTimeout(()=>req.destroy(),3000);
 try{for await(const chunk of req){n+=chunk.length;if(n>4096){req.destroy();throw Error('INVALID_CONTROL_REQUEST')}chunks.push(chunk)}return parseStrictJson(Buffer.concat(chunks,n))}
 finally{clearTimeout(timer)}
}
// Local maintenance UI, no remote access. Capability token held in memory only.
export async function createDeveloperConsole({execute,overview,quota,token,maxConcurrent=4}){
 if(typeof execute!=='function'||typeof token!=='string'||!/^([A-Za-z0-9_-]{43})$/.test(token)||!Number.isInteger(maxConcurrent)||maxConcurrent<1||maxConcurrent>8)throw Error('INVALID_CONSOLE_CONFIG');
 const content=new Map();
 for(const [path,file] of Object.entries(assets))content.set(path,await readFile(new URL(file,import.meta.url)));
 const expected=Buffer.from('Bearer '+token);
 let active=0;
 const server=createServer(async(req,res)=>{
  res.setHeader('cache-control','no-store');res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','no-referrer');res.setHeader('x-frame-options','DENY');res.setHeader('connection','close');
  res.setHeader('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  const addr=server.address(),host=addr&&typeof addr==='object'?'127.0.0.1:'+addr.port:'invalid';
  if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==host){reply(res,403,{code:'ACCESS_DENIED'});return}
  if(req.method==='GET'&&content.has(req.url)){
   const bytes=content.get(req.url);res.writeHead(200,{'content-type':types[req.url],'content-length':bytes.length});res.end(bytes);return;
  }
  if(req.method!=='POST'||!['/api/control','/api/issuer','/api/overview','/api/quota'].includes(req.url)){reply(res,404,{code:'NOT_FOUND'});return}
  const auth=typeof req.headers.authorization==='string'?Buffer.from(req.headers.authorization):Buffer.alloc(0);
  if(req.headers.origin!=='http://'+host||auth.length!==expected.length||!timingSafeEqual(auth,expected)){reply(res,403,{code:'ACCESS_DENIED'});return}
  if(active>=maxConcurrent){reply(res,503,{code:'BUSY'});return}
  active++;
  try{
   const body=await readJson(req);
   if(req.url==='/api/quota'){if(typeof quota!=='function')throw Error('OVERVIEW_UNAVAILABLE');reply(res,200,await quota(body));return}
   if(req.url==='/api/overview'){if(typeof overview!=='function')throw Error('OVERVIEW_UNAVAILABLE');reply(res,200,await overview(body));return}
   if(req.url==='/api/issuer'){reply(res,200,{entry:issuerEntry(body)});return}
   controlOperation(body);
   const result=await execute(body);
   if(result?.status!=='applied'||result.action!==body.action)throw Error('CONTROL_FAILED');
   reply(res,200,{status:'applied',action:body.action});
  }catch(e){
   if(!res.destroyed&&!res.headersSent){const code=safeErrors.has(e?.message)?e.message:'INVALID_CONTROL_REQUEST';reply(res,code==='CONTROL_CONFLICT'?409:code==='CONTROL_DENIED'||code==='UNSAFE_CONTROL_LOGIN'?403:code==='CONTROL_FAILED'||code==='CONTROL_RETRYABLE'||code==='OVERVIEW_UNAVAILABLE'?503:400,{code})}
  }finally{active--}
 });
 server.maxConnections=16;server.maxRequestsPerSocket=1;server.maxHeadersCount=24;server.headersTimeout=3000;server.requestTimeout=5000;server.setTimeout(8000,s=>s.destroy());
 return server;
}
