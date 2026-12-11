import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {IngestionError} from './ingestion.mjs';
const digest=t=>createHash('sha256').update(t).digest('hex');
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const fail=(status,code)=>{throw new IngestionError(status,code)};
// INTERNAL only: principal must originate from a verified identity provider,
// not from a request body, unverified JWT or public project key.
export async function issueVerifiedSession({db,principal,ttlSeconds=900}){
 if(!principal||!id(principal.projectId)||!id(principal.actorId)||!Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>3600)fail(400,'REQUEST');
 const token=randomBytes(32).toString('base64url'),sessionId=randomUUID();
 let result;
 try{result=await db.query('SELECT ar_map.issue_session($1,$2,$3,$4,$5) AS expires_at',[principal.projectId,principal.actorId,sessionId,digest(token),ttlSeconds])}
 catch(e){if(e.code==='42501')fail(403,'ACCESS_DENIED');if(e.code==='54000')fail(429,'SESSION_LIMIT');fail(503,'UNAVAILABLE')}
 const expiry=new Date(result.rows[0]?.expires_at);
 if(result.rows.length!==1||!Number.isFinite(expiry.getTime()))fail(503,'INTEGRITY');
 return {sessionId,token,expiresAt:expiry.toISOString()};
}
export async function revokeOwnSession({db,token}){
 if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(token))fail(401,'AUTH_REQUIRED');
 try{await db.query('SELECT ar_map.revoke_session($1)',[digest(token)])}
 catch{fail(503,'UNAVAILABLE')}
}
