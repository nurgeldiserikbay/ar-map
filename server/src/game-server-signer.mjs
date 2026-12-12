// Server-only reference adapter. Never bundle in browser or Unity clients.
import {createPrivateKey,createPublicKey,randomBytes,sign,KeyObject} from 'node:crypto';
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
export function createGameSigner({projectId,issuer,kid,privateKey,now=()=>Math.floor(Date.now()/1000),ttlSeconds=45}){
 if(![projectId,issuer,kid].every(id)||!Number.isInteger(ttlSeconds)||ttlSeconds<1||ttlSeconds>60)throw Error('INVALID_SIGNER_CONFIG');
 const key=privateKey instanceof KeyObject?privateKey:createPrivateKey(privateKey);
 if(key.type!=='private'||key.asymmetricKeyType!=='ed25519')throw Error('INVALID_SIGNER_CONFIG');
 const header=enc({alg:'EdDSA',typ:'ar-map+jwt',kid});
 return Object.freeze({
  publicIssuerEntry(){return {projectId,issuer,kid,publicKeyPem:createPublicKey(key).export({type:'spki',format:'pem'})}},
  // actorId must be taken from the already authenticated server principal,
  // never from untrusted client parameters. Age/consent stay in AR Map DB.
  signForAuthenticatedActor(actorId){
   const iat=now();if(!id(actorId)||!Number.isSafeInteger(iat)||iat<0||!Number.isSafeInteger(iat+ttlSeconds))throw Error('INVALID_ACTOR');
   const payload=enc({iss:issuer,aud:'ar-map-session-v1',project:projectId,sub:actorId,jti:randomBytes(24).toString('base64url'),iat,exp:iat+ttlSeconds});
   const data=header+'.'+payload;return data+'.'+sign(null,Buffer.from(data),key).toString('base64url');
  }
 });
}
