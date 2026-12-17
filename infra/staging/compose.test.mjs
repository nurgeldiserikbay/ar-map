import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {validateEnvironment} from './preflight.mjs';

const compose=fileURLToPath(new URL('./compose.yaml',import.meta.url));
const image='registry.example.com/armap@sha256:'+'a'.repeat(64);
const api='postgresql://map_api_login:test-only@db.example.com/armap_staging';
const identity='postgresql://map_exchange_login:other-test@db.example.com/armap_staging';
const {publicKey}=generateKeyPairSync('ed25519');
const issuers=JSON.stringify([{projectId:'game-staging',issuer:'backend',kid:'key1',publicKeyPem:publicKey.export({type:'spki',format:'pem'})}]);
function config(cache,studio){
 const env={PATH:process.env.PATH,HOME:process.env.HOME,COMPOSE_DISABLE_ENV_FILE:'1',AR_MAP_ENV:'staging',AR_MAP_IMAGE:image,API_LOOPBACK_PORT:'18080',IDENTITY_LOOPBACK_PORT:'18081',DATABASE_URL:api,IDENTITY_DATABASE_URL:identity,IDENTITY_ISSUERS_JSON:issuers,MAP_BLOB_CACHE_DIR:cache,MAP_CORS_ORIGINS:'https://game.example.com',MAP_TRUSTED_PROXIES:'172.20.0.1',IDENTITY_TRUSTED_PROXIES:'172.21.0.1'};
 if(studio!==undefined)env.MAP_STUDIO_ENABLED=studio;
 validateEnvironment(env);
 return JSON.parse(execFileSync('docker',['compose','--project-name','armap-staging','-f',compose,'config','--format','json'],{env,encoding:'utf8',timeout:15000}));
}
for(const cache of ['', '/run/armap-cache'])test('real Compose render, cache '+(cache?'enabled':'disabled'),()=>{
 const c=config(cache),a=c.services.api,i=c.services.identity;
 assert.equal(c.name,'armap-staging');
 assert.deepEqual(Object.keys(c.services).sort(),['api','identity']);
 for(const [s,port,target,network] of [[a,'18080',8080,'api_net'],[i,'18081',8081,'identity_net']]){
  assert.equal(s.image,image);assert.equal(s.user,'1000:1000');assert.equal(s.read_only,true);
  assert.deepEqual(s.cap_drop,['ALL']);assert.ok(s.security_opt.some(x=>x.replace('=',':')==='no-new-privileges:true'));
  assert.equal(Number(s.mem_limit),512*1024*1024);
  assert.deepEqual(Object.keys(s.networks),[network]);
  assert.equal(s.ports.length,1);assert.equal(s.ports[0].host_ip,'127.0.0.1');assert.equal(String(s.ports[0].published),port);assert.equal(Number(s.ports[0].target),target);
  assert.equal(s.volumes?.length??0,0);
 }
 assert.equal(a.environment.DATABASE_URL,api);assert.equal(a.environment.IDENTITY_DATABASE_URL,undefined);
 assert.equal(i.environment.IDENTITY_DATABASE_URL,identity);assert.equal(i.environment.DATABASE_URL,undefined);
 assert.equal(i.environment.IDENTITY_ISSUERS_JSON,issuers);assert.equal(a.environment.IDENTITY_ISSUERS_JSON,undefined);
 assert.equal(a.environment.MAP_FORBID_DIRECT_ISSUANCE,'1');
 assert.equal(a.environment.MAP_STUDIO_ENABLED,'0');
 assert.equal(i.environment.MAP_STUDIO_ENABLED,undefined);
 assert.equal(a.environment.MAP_CORS_ORIGINS,'https://game.example.com');
 assert.equal(a.environment.MAP_TRUSTED_PROXIES,'172.20.0.1');
 assert.equal(i.environment.IDENTITY_TRUSTED_PROXIES,'172.21.0.1');
 assert.equal(a.environment.MAP_BLOB_CACHE_DIR,cache);
 assert.equal(a.environment.MAP_FILE_CACHE_MAX_BYTES,'67108864');
 assert.equal(a.environment.MAP_FILE_CACHE_MAX_ENTRIES,'128');
 assert.equal(a.tmpfs.length,1);
 const [mount,options]=a.tmpfs[0].split(':');assert.equal(mount,'/run/armap-cache');
 for(const option of ['rw','noexec','nosuid','nodev','size=80m','mode=0700','uid=1000','gid=1000'])assert.ok(options.split(',').includes(option),option);
 assert.equal(i.tmpfs?.length??0,0);
});

test('explicit Studio opt-in reaches API only',()=>{
 const c=config('','1');assert.equal(c.services.api.environment.MAP_STUDIO_ENABLED,'1');assert.equal(c.services.identity.environment.MAP_STUDIO_ENABLED,undefined);
});
