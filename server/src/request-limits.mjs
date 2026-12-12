import {isIP} from 'node:net';
import {IngestionError} from './ingestion.mjs';
const fail=(status,code)=>{throw new IngestionError(status,code)};
// Bounded per-process peer limiter. No forwarded headers are trusted here.
// Fixed window per peer; expired entries ordered by insertion.
export function createPeerLimiter({limit=600,windowMs=60000,maxPeers=4096,now=()=>performance.now()}={}){
 if(!Number.isInteger(limit)||limit<1||!Number.isInteger(windowMs)||windowMs<1||!Number.isInteger(maxPeers)||maxPeers<1)throw Error('INVALID_RATE_CONFIG');
 const peers=new Map();
 return Object.freeze({
  admit(peer){
   if(typeof peer!=='string'||peer.length>128||!peer)return false;
   const t=now();
   for(const [k,v] of peers){if(t-v.start<windowMs)break;peers.delete(k)}
   const v=peers.get(peer);
   if(v){if(v.used>=limit)return false;v.used++;return true}
   if(peers.size>=maxPeers)return false;
   peers.set(peer,{start:t,used:1});return true;
  }
 });
}
export function createRequestGuard({db,peerLimiter=createPeerLimiter()}){
 return Object.freeze({
  peer(address){if(!peerLimiter.admit(address))fail(429,'RATE_LIMITED')},
  async actor(tokenDigest,kind){
   let r;try{r=await db.query('SELECT ar_map.admit_request($1,$2) AS admitted',[tokenDigest,kind])}
   catch(e){if(e.code==='42501')fail(403,'ACCESS_DENIED');fail(503,'UNAVAILABLE')}
   if(r.rows.length!==1||typeof r.rows[0].admitted!=='boolean')fail(503,'INTEGRITY');
   if(!r.rows[0].admitted)fail(429,'RATE_LIMITED');
  },
  // Opaque key of (project, actor) of an active session (migration 021), for
  // per-actor limits held in process memory. Never logged or returned.
  async principal(tokenDigest){
   let r;try{r=await db.query('SELECT ar_map.stream_principal($1) AS principal',[tokenDigest])}
   catch(e){if(e.code==='42501')fail(403,'ACCESS_DENIED');fail(503,'UNAVAILABLE')}
   const p=r.rows.length===1?r.rows[0].principal:undefined;
   if(typeof p!=='string'||!/^[0-9a-f]{64}$/.test(p))fail(503,'INTEGRITY');
   return p;
  }
 });
}

// Opt-in: behind TLS proxies every socket peer is the proxy, so a per-peer budget
// silently becomes one global budget. Only connections whose socket address is an
// exact listed proxy may name the client, via the RIGHTMOST X-Forwarded-For entry
// (the one that proxy appended). Anything else keeps the socket address.
export function parseTrustedProxies(value){
 if(value===undefined||value==='')return new Set();
 const list=String(value).split(',').map(x=>x.trim());
 if(list.length>32||list.some(x=>!isIP(x)))throw Error('INVALID_TRUSTED_PROXIES');
 return new Set(list);
}
export function clientAddress(req,trustedProxies=new Set()){
 const peer=req.socket?.remoteAddress;
 if(!trustedProxies.size||!trustedProxies.has(peer))return peer;
 const header=req.headers['x-forwarded-for'];
 if(typeof header!=='string'||header.length>1024)return peer;
 const last=header.split(',').at(-1).trim();
 return isIP(last)?last:peer;
}
