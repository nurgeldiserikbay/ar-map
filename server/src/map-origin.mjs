import {createPublicKey,verify,createHash} from 'node:crypto';
import {parseStrictJson} from './ingestion.mjs';
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const digest=x=>typeof x==='string'&&x.length===64&&!/[^0-9a-f]/.test(x);
const exact=(x,k)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const invalid=()=>{throw Error('INVALID_MAP_ORIGIN_RECEIPT')};
function decode(s){if(!s||/[^A-Za-z0-9_-]/.test(s))invalid();const b=Buffer.from(s,'base64url');if(b.toString('base64url')!==s)invalid();return b}
export function createMapOriginVerifier(entries,{now=()=>Math.floor(Date.now()/1000)}={}){
 if(!Array.isArray(entries)||entries.length<1||entries.length>1000)throw Error('INVALID_MAP_ORIGIN_KEYS');
 const keys=new Map();
 for(const e of entries){
  if(!exact(e,['projectId','issuer','kid','publicKeyPem'])||![e.projectId,e.issuer,e.kid].every(id)||typeof e.publicKeyPem!=='string'||e.publicKeyPem.length>2048||!e.publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----'))throw Error('INVALID_MAP_ORIGIN_KEYS');
  const k=createPublicKey(e.publicKeyPem),index=JSON.stringify([e.projectId,e.issuer,e.kid]);if(k.asymmetricKeyType!=='ed25519'||keys.has(index))throw Error('INVALID_MAP_ORIGIN_KEYS');keys.set(index,k);
 }
 return receipt=>{
  if(typeof receipt!=='string'||receipt.length>8192)invalid();
  const p=receipt.split('.');if(p.length!==3)invalid();
  let h,c,s;try{h=parseStrictJson(decode(p[0]));c=parseStrictJson(decode(p[1]));s=decode(p[2])}catch{invalid()}
  if(!exact(h,['alg','typ','kid'])||h.alg!=='EdDSA'||h.typ!=='ar-map-origin+jwt'||!id(h.kid)||s.length!==64)invalid();
  if(!exact(c,['iss','aud','project','sub','space','map','candidate','frame','generation','sha256','jti','iat','exp'])||c.aud!=='ar-map-origin-v1'||![c.iss,c.project,c.sub,c.space,c.map,c.candidate,c.frame,c.jti].every(id)||c.jti.length<16||!digest(c.sha256)||!Number.isSafeInteger(c.generation)||c.generation<0||!Number.isSafeInteger(c.iat)||!Number.isSafeInteger(c.exp))invalid();
  const t=now();if(!Number.isSafeInteger(t)||c.iat<0||c.iat>t||c.exp<=t||c.exp<=c.iat||c.exp-c.iat>120)invalid();
  const key=keys.get(JSON.stringify([c.project,c.iss,h.kid]));if(!key||!verify(null,Buffer.from(p[0]+'.'+p[1]),key,s))invalid();
  return Object.freeze({project:c.project,actor:c.sub,space:c.space,map:c.map,candidate:c.candidate,frame:c.frame,generation:c.generation,bodyDigest:c.sha256,issuer:c.iss,kid:h.kid,jti:c.jti,receiptDigest:createHash('sha256').update(receipt).digest('hex'),expires:c.exp});
 };
}
// Trusted verifier adapter, not public HTTP. Separate restricted DB login.
export function createMapOriginRecorder({db,verifyReceipt}){
 if(!db||typeof db.query!=='function'||typeof verifyReceipt!=='function')throw Error('INVALID_MAP_ORIGIN_CONFIG');
 return async receipt=>{
  const p=verifyReceipt(receipt);
  let r;try{r=await db.query('SELECT ar_map.record_map_origin($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) AS applied',[p.project,p.actor,p.space,p.map,p.candidate,p.frame,p.generation,p.bodyDigest,p.issuer,p.kid,p.jti,p.receiptDigest,p.expires])}
  catch(e){throw Error(e?.code==='23505'?'MAP_ORIGIN_CONFLICT':e?.code==='42501'||e?.code==='22023'?'MAP_ORIGIN_DENIED':'MAP_ORIGIN_UNAVAILABLE')}
  if(r.rows?.length!==1||typeof r.rows[0].applied!=='boolean')throw Error('MAP_ORIGIN_UNAVAILABLE');
  return {applied:r.rows[0].applied};
 };
}
