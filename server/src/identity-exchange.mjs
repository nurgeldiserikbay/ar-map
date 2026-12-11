import {createPublicKey,verify,randomBytes,randomUUID,createHash} from 'node:crypto';
import {IngestionError,parseStrictJson} from './ingestion.mjs';
const fail=(status,code)=>{throw new IngestionError(status,code)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const invalid=()=>fail(401,'INVALID_ASSERTION');
function decode(s){
 if(!s.length||/[^A-Za-z0-9_-]/.test(s))invalid();
 const b=Buffer.from(s,'base64url');if(b.toString('base64url')!==s)invalid();return b;
}
export function createAssertionVerifier(entries,{now=()=>Math.floor(Date.now()/1000)}={}){
 if(!Array.isArray(entries)||entries.length<1||entries.length>1000)throw Error('INVALID_ISSUER_CONFIG');
 const keys=new Map();
 for(const e of entries){
  if(!e||!id(e.projectId)||!id(e.issuer)||!id(e.kid)||typeof e.publicKeyPem!=='string'||e.publicKeyPem.length>2048||!e.publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----'))throw Error('INVALID_ISSUER_CONFIG');
  const key=createPublicKey(e.publicKeyPem),index=JSON.stringify([e.projectId,e.issuer,e.kid]);
  if(key.asymmetricKeyType!=='ed25519'||keys.has(index))throw Error('INVALID_ISSUER_CONFIG');
  keys.set(index,key);
 }
 return assertion=>{
  if(typeof assertion!=='string'||assertion.length>8192)invalid();
  const parts=assertion.split('.');if(parts.length!==3)invalid();
  let h,p,s;try{h=parseStrictJson(decode(parts[0]));p=parseStrictJson(decode(parts[1]));s=decode(parts[2])}catch{invalid()}
  if(!exact(h,['alg','typ','kid'])||h.alg!=='EdDSA'||h.typ!=='ar-map+jwt'||!id(h.kid)||s.length!==64)invalid();
  if(!exact(p,['iss','aud','project','sub','jti','iat','exp'])||p.aud!=='ar-map-session-v1'||![p.iss,p.project,p.sub,p.jti].every(id)||p.jti.length<16||!Number.isSafeInteger(p.iat)||!Number.isSafeInteger(p.exp))invalid();
  const t=now();
  if(p.iat>t||p.iat<0||p.exp<=t||p.exp<=p.iat||p.exp-p.iat>60)invalid();
  const key=keys.get(JSON.stringify([p.project,p.iss,h.kid]));
  if(!key||!verify(null,Buffer.from(parts[0]+'.'+parts[1]),key,s))invalid();
  return Object.freeze({projectId:p.project,actorId:p.sub,jti:p.jti,expires:p.exp});
 };
}
export function createIdentityExchange({db,verifyAssertion}){
 if(!db||typeof db.query!=='function'||typeof verifyAssertion!=='function')throw Error('INVALID_EXCHANGE_CONFIG');
 return async assertion=>{
  const p=verifyAssertion(assertion);
  const token=randomBytes(32).toString('base64url'),sessionId=randomUUID(),digest=createHash('sha256').update(token).digest('hex');
  let r;try{r=await db.query('SELECT ar_map.exchange_assertion($1,$2,$3,$4,$5,$6) AS expires_at',[p.projectId,p.actorId,p.jti,p.expires,sessionId,digest])}
  catch(e){if(['42501','23503','23505','22023'].includes(e.code))fail(401,'INVALID_ASSERTION');if(e.code==='54000')fail(429,'SESSION_LIMIT');fail(503,'UNAVAILABLE')}
  const expiry=new Date(r.rows[0]?.expires_at);
  if(r.rows.length!==1||!Number.isFinite(expiry.getTime()))fail(503,'INTEGRITY');
  return {sessionId,token,expiresAt:expiry.toISOString()};
 };
}
