import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {createGameSigner} from './game-server-signer.mjs';
import {createAssertionVerifier} from './identity-exchange.mjs';
import {createGameIntegration} from '../integration-kit/client.mjs';
const now=()=>1760000000000;
const {privateKey}=generateKeyPairSync('ed25519');
const signer=createGameSigner({projectId:'game',issuer:'backend',kid:'k1',privateKey,now:()=>Math.floor(now()/1000)});
const verify=createAssertionVerifier([signer.publicIssuerEntry()],{now:()=>Math.floor(now()/1000)});
const token='x'.repeat(43);
const draft={schema:1,spaceId:'space',mapId:'map',baseRevision:null,frameId:'frame',convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:[{id:'p',position:[1,2,3],descriptor:null,observations:1}]};
const bytes=Buffer.from(JSON.stringify(draft));
const digest=createHash('sha256').update(bytes).digest('hex');
const headers={'content-type':'application/json','x-map-revision':'rev','x-map-generation':'1','x-map-sha256':digest};
function kit(fetchImpl,opts={}){return createGameIntegration({identityUrl:'https://identity.example',apiUrl:'https://map.example',signer,fetchImpl,now,...opts})}
test('game identity exchange interoperates with real signature verifier',async()=>{
 const seen=[];const k=kit(async(url,o)=>{
  assert.equal(url,'https://identity.example/v1/session/exchange');assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');
  const assertion=JSON.parse(o.body).assertion,p=verify(assertion);assert.equal(p.actorId,'player');seen.push(p.jti);
  return new Response(JSON.stringify({sessionId:'session',token,expiresAt:new Date(now()+900000).toISOString()}),{status:201,headers:{'content-type':'application/json'}})
 });
 assert.equal((await k.exchangeForAuthenticatedActor('player')).token,token);await k.exchangeForAuthenticatedActor('player');assert.notEqual(seen[0],seen[1]);
});
test('map context uses current revision and distinct frame ID, checks exact digest',async()=>{
 const k=kit(async(url,o)=>{assert.equal(url,'https://map.example/v1/spaces/space/maps/map/head');assert.equal(o.headers.authorization,'Bearer '+token);return new Response(bytes,{headers})});
 const r=await k.loadMapContext({spaceId:'space',mapId:'map',token});
 assert.deepEqual(r.context,{spaceId:'space',mapId:'map',frameId:'frame',mapRevision:'rev',generation:1});assert.equal(r.digest,digest);
 for(const h of [{...headers,'x-map-sha256':'0'.repeat(64)},{...headers,'x-map-generation':'9007199254740992'},{...headers,'x-map-revision':''}])await assert.rejects(kit(async()=>new Response(bytes,{headers:h})).loadMapContext({spaceId:'space',mapId:'map',token}),{code:'INVALID_RESPONSE'});
 await assert.rejects(kit(async()=>new Response(bytes,{headers})).loadMapContext({spaceId:'other',mapId:'map',token}),{code:'INVALID_RESPONSE'});
});
test('invalid origin, rate limit, malformed response, timeout and cancellation',async()=>{
 assert.throws(()=>kit(()=>{}, {apiUrl:'http://example.com'}),{code:'INVALID_CONFIG'});
 assert.throws(()=>kit(()=>{}, {identityUrl:'https://identity.example/path'}),{code:'INVALID_CONFIG'});
 await assert.rejects(kit(async()=>new Response('',{status:429})).exchangeForAuthenticatedActor('player'),{code:'RATE_LIMITED'});
 await assert.rejects(kit(async()=>new Response(JSON.stringify({sessionId:'s',token,expiresAt:new Date(now()-1).toISOString()}),{status:201,headers:{'content-type':'application/json'}})).exchangeForAuthenticatedActor('player'),{code:'INVALID_RESPONSE'});
 const hanging=async(_u,{signal})=>new Promise((_,reject)=>{if(signal.aborted)return reject(signal.reason);signal.addEventListener('abort',()=>reject(signal.reason),{once:true})});
 const keep=setTimeout(()=>{},100);try{await assert.rejects(kit(hanging,{timeoutMs:10}).exchangeForAuthenticatedActor('player'),{code:'TIMEOUT'})}finally{clearTimeout(keep)}
 const c=new AbortController();c.abort();await assert.rejects(kit(hanging).exchangeForAuthenticatedActor('player',c.signal),{code:'CANCELLED'});
});
