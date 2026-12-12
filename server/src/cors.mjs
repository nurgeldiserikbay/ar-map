// Explicit-origin CORS for browser SDKs. Default: disabled (no headers, same as before).
// Bearer tokens only: never Access-Control-Allow-Credentials, never wildcard origins.
const loopback=new Set(['localhost','127.0.0.1','[::1]']);
export function parseCorsOrigins(value){
 if(value===undefined||value==='')return new Set();
 const list=String(value).split(',').map(x=>x.trim());
 if(list.length>32)throw Error('INVALID_CORS_ORIGINS');
 for(const o of list){
  let u;try{u=new URL(o)}catch{throw Error('INVALID_CORS_ORIGINS')}
  // Exact origin only: scheme://host[:port], https unless loopback development.
  if(u.origin!==o||!/^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:]+\])$/.test(u.hostname)||!(u.protocol==='https:'||(u.protocol==='http:'&&loopback.has(u.hostname))))throw Error('INVALID_CORS_ORIGINS');
 }
 return new Set(list);
}
const METHODS='GET, POST, PUT, PATCH, DELETE';
const HEADERS=new Set(['authorization','content-type','idempotency-key','x-map-generation','if-none-match']);
const EXPOSE='x-map-revision, x-map-generation, x-map-sha256, etag, retry-after';
export function createCors(origins=new Set()){
 return Object.freeze({
  // Returns true when the request was a preflight and has been answered.
  apply(req,res){
   const origin=req.headers.origin;
   if(!origins.size||origin===undefined)return false;
   const allowed=typeof origin==='string'&&origins.has(origin);
   if(req.method==='OPTIONS'){
    const method=req.headers['access-control-request-method'];
    const asked=String(req.headers['access-control-request-headers']??'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
    const ok=allowed&&typeof method==='string'&&METHODS.split(', ').includes(method)&&asked.length<=8&&asked.every(h=>HEADERS.has(h));
    res.writeHead(ok?204:403,{...(ok?{'access-control-allow-origin':origin,'access-control-allow-methods':METHODS,'access-control-allow-headers':[...HEADERS].join(', '),'access-control-max-age':'600'}:{}),'vary':'origin','cache-control':'no-store','content-length':0,'connection':'close'});
    res.end();return true;
   }
   res.setHeader('vary','origin');
   if(allowed){res.setHeader('access-control-allow-origin',origin);res.setHeader('access-control-expose-headers',EXPOSE)}
   return false;
  }
 });
}
