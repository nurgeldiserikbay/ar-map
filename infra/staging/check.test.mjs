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
