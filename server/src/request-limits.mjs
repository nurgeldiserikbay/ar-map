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
  }
 });
}
