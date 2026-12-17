import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {validateEnvironment} from './preflight.mjs';
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const entry={projectId:'game-staging',issuer:'backend',kid:'key1',publicKeyPem:publicKey.export({type:'spki',format:'pem'})};
const env={AR_MAP_ENV:'staging',AR_MAP_IMAGE:'registry.example.com/armap@sha256:'+'a'.repeat(64),API_LOOPBACK_PORT:'18080',IDENTITY_LOOPBACK_PORT:'18081',DATABASE_URL:'postgresql://map_api_login:test-only@db.example.com/armap_staging',IDENTITY_DATABASE_URL:'postgresql://map_exchange_login:another-test@db.example.com/armap_staging',IDENTITY_ISSUERS_JSON:JSON.stringify([entry])};
test('valid staging configuration produces only nonsecret metadata',()=>assert.deepEqual(validateEnvironment(env),{environment:'staging',apiPort:18080,identityPort:18081}));
test('rejects mutable images, shared credentials, wrong DB, unsafe ports and placeholder issuer',()=>{
 for(const change of [{AR_MAP_IMAGE:'registry.example.com/armap:latest'},{IDENTITY_DATABASE_URL:env.DATABASE_URL},{DATABASE_URL:env.DATABASE_URL.replace('armap_staging','armap_production')},{DATABASE_URL:env.DATABASE_URL.replace('db.example.com','127.0.0.1')},{DATABASE_URL:env.DATABASE_URL.replace('map_api_login','postgres')},{DATABASE_URL:env.DATABASE_URL+'?sslmode=disable'},{IDENTITY_LOOPBACK_PORT:'18080'},{MAP_PEER_LIMIT:'0'},{IDENTITY_ISSUERS_JSON:'[]'},{IDENTITY_ISSUERS_JSON:JSON.stringify([entry,entry])},{IDENTITY_ISSUERS_JSON:JSON.stringify([{...entry,publicKeyPem:privateKey.export({type:'pkcs8',format:'pem'})}])}])assert.throws(()=>validateEnvironment({...env,...change}),/^Error: INVALID_/);
});

test('optional browser origins use exact HTTPS staging origins',()=>{
 for(const origins of ['', 'https://game.example.com, https://other.example.com'])assert.doesNotThrow(()=>validateEnvironment({...env,MAP_CORS_ORIGINS:origins}));
 for(const origins of ['*','https://game.example.com/path','http://localhost:5173','https://*.example.com'])assert.throws(()=>validateEnvironment({...env,MAP_CORS_ORIGINS:origins}),/INVALID_MAP_CORS_ORIGINS/);
});

test('optional trusted peers reject ranges, names and wildcard addresses',()=>{
 for(const name of ['MAP_TRUSTED_PROXIES','IDENTITY_TRUSTED_PROXIES']){
  for(const value of ['', '172.20.0.1, ::1'])assert.doesNotThrow(()=>validateEnvironment({...env,[name]:value}));
  for(const value of ['*','172.20.0.0/16','proxy.local','172.20.0.1,',Array(33).fill('127.0.0.1').join(',')])assert.throws(()=>validateEnvironment({...env,[name]:value}),new RegExp('INVALID_'+name));
 }
});

test('optional staging cache is restricted to the dedicated volatile mount',()=>{
 for(const value of ['', '/run/armap-cache'])assert.doesNotThrow(()=>validateEnvironment({...env,MAP_BLOB_CACHE_DIR:value}));
 for(const value of ['/tmp','/data/cache','/run/armap-cache/../other','relative','/run/armap-cache/'])assert.throws(()=>validateEnvironment({...env,MAP_BLOB_CACHE_DIR:value}),/INVALID_MAP_BLOB_CACHE_DIR/);
});

test('Studio flag is explicit and strict',()=>{
 for(const value of [undefined,'0','1'])assert.doesNotThrow(()=>validateEnvironment({...env,MAP_STUDIO_ENABLED:value}));
 for(const value of ['', 'true','2',' 1','1 '])assert.throws(()=>validateEnvironment({...env,MAP_STUDIO_ENABLED:value}),/INVALID_MAP_STUDIO_ENABLED/);
});
