// No network or secrets printed. Validates configuration, not authorization or capacity.
import {createPublicKey} from 'node:crypto';
import {isIP} from 'node:net';
import {parseCorsOrigins} from '../../server/src/cors.mjs';
const invalid=field=>{throw Error('INVALID_'+field)};
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
function database(value,field){
 let u;try{u=new URL(value)}catch{invalid(field)}
 if(!['postgresql:','postgres:'].includes(u.protocol)||!u.username||!u.password||!u.hostname||u.pathname.length<2||u.search||u.hash)invalid(field);
 const host=u.hostname.toLowerCase().replace(/^\[|\]$/g,'');
 if(isIP(host)||!host.includes('.')||host.endsWith('.invalid')||host.endsWith('.localhost'))invalid(field);
 let user,db;try{user=decodeURIComponent(u.username);db=decodeURIComponent(u.pathname.slice(1))}catch{invalid(field)}
 if(!id(user)||!id(db)||!u.password||/REPLACE/i.test(u.password)||['postgres','armap','ar_map_owner','ar_map_control','ar_map_identity','ar_map_api','ar_map_exchange'].includes(user))invalid(field);
 return {host,port:u.port||'5432',user,db};
}
function port(v,name,min=1024,max=65535){if(typeof v!=='string'||!/^[1-9][0-9]{0,4}$/.test(v)||/\s/.test(v)||Number(v)<min||Number(v)>max)invalid(name);return Number(v)}
export function validateEnvironment(e){
 if(!['development','staging','production'].includes(e.AR_MAP_ENV))invalid('AR_MAP_ENV');
 if(typeof e.AR_MAP_IMAGE!=='string'||/\s/.test(e.AR_MAP_IMAGE)||!/^([a-z0-9][a-z0-9.:-]*\/)+[a-z0-9][a-z0-9._/-]*@sha256:[0-9a-f]{64}$/.test(e.AR_MAP_IMAGE)||e.AR_MAP_IMAGE.includes('.invalid/')||e.AR_MAP_IMAGE.endsWith('0'.repeat(64)))invalid('AR_MAP_IMAGE');
 const api=database(e.DATABASE_URL,'DATABASE_URL'),exchange=database(e.IDENTITY_DATABASE_URL,'IDENTITY_DATABASE_URL');
 if(api.user===exchange.user||api.host!==exchange.host||api.port!==exchange.port||api.db!==exchange.db||!api.db.endsWith('_'+e.AR_MAP_ENV))invalid('DATABASE_SEPARATION');
 const a=port(e.API_LOOPBACK_PORT,'API_LOOPBACK_PORT'),b=port(e.IDENTITY_LOOPBACK_PORT,'IDENTITY_LOOPBACK_PORT');if(a===b)invalid('PORT_COLLISION');
 port(e.MAP_PEER_LIMIT??'600','MAP_PEER_LIMIT',1,10000);port(e.IDENTITY_PEER_LIMIT??'60','IDENTITY_PEER_LIMIT',1,10000);
 if(e.MAP_STUDIO_ENABLED!==undefined&&!['0','1'].includes(e.MAP_STUDIO_ENABLED))invalid('MAP_STUDIO_ENABLED');
 // Optional volatile cache only: no host path or persistent volume is accepted.
 if(e.MAP_BLOB_CACHE_DIR!==undefined&&e.MAP_BLOB_CACHE_DIR!==''&&e.MAP_BLOB_CACHE_DIR!=='/run/armap-cache')invalid('MAP_BLOB_CACHE_DIR');
 // Use the runtime parser to avoid accepting configuration the service rejects.
 try{const origins=parseCorsOrigins(e.MAP_CORS_ORIGINS);if(e.AR_MAP_ENV!=='development'&&[...origins].some(o=>!o.startsWith('https://')))invalid('MAP_CORS_ORIGINS')}catch{invalid('MAP_CORS_ORIGINS')}
 // Explicit exact socket peers only, matching runtime grammar; trust remains disabled by default.
 for(const name of ['MAP_TRUSTED_PROXIES','IDENTITY_TRUSTED_PROXIES']){
  const value=e[name];if(value===undefined||value==='')continue;
  if(typeof value!=='string')invalid(name);
  const peers=value.split(',').map(x=>x.trim());
  if(peers.length>32||peers.some(x=>!isIP(x)))invalid(name);
 }
 let entries;try{if(typeof e.IDENTITY_ISSUERS_JSON!=='string'||e.IDENTITY_ISSUERS_JSON.length>262144)invalid('IDENTITY_ISSUERS_JSON');entries=JSON.parse(e.IDENTITY_ISSUERS_JSON)}catch{invalid('IDENTITY_ISSUERS_JSON')}
 if(!Array.isArray(entries)||entries.length<1||entries.length>1000)invalid('IDENTITY_ISSUERS_JSON');
 const seen=new Set();for(const x of entries){
  if(!x||Object.keys(x).length!==4||![x.projectId,x.issuer,x.kid].every(id)||typeof x.publicKeyPem!=='string'||x.publicKeyPem.length>2048||!x.publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----'))invalid('IDENTITY_ISSUERS_JSON');
  try{if(createPublicKey(x.publicKeyPem).asymmetricKeyType!=='ed25519')invalid('IDENTITY_ISSUERS_JSON')}catch{invalid('IDENTITY_ISSUERS_JSON')}
  const k=JSON.stringify([x.projectId,x.issuer,x.kid]);if(seen.has(k))invalid('IDENTITY_ISSUERS_JSON');seen.add(k);
 }
 return Object.freeze({environment:e.AR_MAP_ENV,apiPort:a,identityPort:b});
}
