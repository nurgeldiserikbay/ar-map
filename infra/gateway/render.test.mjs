import test from 'node:test';
import assert from 'node:assert/strict';
import {renderGateway} from './render.mjs';
import {MAX_STUDIO_UPLOAD_BYTES} from '../../server/studio/upload.mjs';
const env={AR_MAP_ENV:'staging',API_DOMAIN:'api.stage.example.com',IDENTITY_DOMAIN:'identity.stage.example.com',IDENTITY_PRIVATE_IP:'10.20.30.40',API_LOOPBACK_PORT:'18080',IDENTITY_LOOPBACK_PORT:'18081'};
test('isolated TLS listeners, no private routes or forwarding of untrusted IPs',()=>{
 const c=renderGateway(env);
 assert.match(c,/listen 10\.20\.30\.40:8443 ssl;/);
 assert.match(c,/ssl_verify_client on;/);
 assert.match(c,/location = \/v1\/session\/exchange/);
 assert.match(c,/proxy_set_header X-Forwarded-For \$remote_addr;/);
 assert.doesNotMatch(c,/\$proxy_add_x_forwarded_for|location .*healthz|location .*readyz|location .*metrics|proxy_pass https?:\/\/[^1]/);
 assert.match(c,/proxy_buffering off;/);assert.match(c,/proxy_next_upstream off;/);
 assert.equal((c.match(/access_log off;/g)||[]).length,2);
});
test('public edge admits exact Studio frame, identity retains small limit',()=>{
 const c=renderGateway(env);
 assert.equal(MAX_STUDIO_UPLOAD_BYTES,10493956);
 assert.deepEqual([...c.matchAll(/client_max_body_size ([^;]+);/g)].map(m=>m[1]),[String(MAX_STUDIO_UPLOAD_BYTES),'9k']);
});
test('rejects production, public identity address, collision and config injection',()=>{
 for(const x of [{AR_MAP_ENV:'production'},{IDENTITY_PRIVATE_IP:'0.0.0.0'},{IDENTITY_PRIVATE_IP:'8.8.8.8'},{IDENTITY_PRIVATE_IP:'127.0.0.1'},{IDENTITY_DOMAIN:env.API_DOMAIN},{API_DOMAIN:'api.example.com; include /tmp/x'},{API_DOMAIN:'api.example.com\n'},{API_LOOPBACK_PORT:'18081'},{API_HTTPS_PORT:'8443'},{GATEWAY_TLS_DIR:'/tmp/../etc'},{GATEWAY_TLS_DIR:'/tmp/a;foo'},{IDENTITY_HTTPS_PORT:'8443\n'}])assert.throws(()=>renderGateway({...env,...x}),/INVALID_GATEWAY_CONFIG/);
});
