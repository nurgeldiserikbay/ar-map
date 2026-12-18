import {isIP} from 'node:net';
import {pathToFileURL} from 'node:url';
import {MAX_STUDIO_UPLOAD_BYTES} from '../../server/studio/upload.mjs';
const fail=()=>{throw Error('INVALID_GATEWAY_CONFIG')};
function domain(x){if(typeof x!=='string'||x.length>253||!x.includes('.')||!x.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))||/[^a-z0-9.-]/.test(x)||isIP(x)||x.endsWith('.invalid')||x.endsWith('.localhost'))fail();return x}
function port(x){if(typeof x!=='string'||/[^0-9]/.test(x)||! /^[1-9][0-9]{0,4}$/.test(x)||Number(x)<1||Number(x)>65535)fail();return Number(x)}
function privateIPv4(x){if(isIP(x)!==4)fail();const [a,b]=x.split('.').map(Number);if(!(a===10||a===172&&b>=16&&b<=31||a===192&&b===168))fail();return x}
function tlsDirectory(x){if(typeof x!=='string'||!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(x)||/[^A-Za-z0-9_/-]/.test(x))fail();return x}
export function renderGateway(e){
 if(e.AR_MAP_ENV!=='staging')fail();
 const api=domain(e.API_DOMAIN),identity=domain(e.IDENTITY_DOMAIN),ip=privateIPv4(e.IDENTITY_PRIVATE_IP),apiPort=port(e.API_LOOPBACK_PORT),identityPort=port(e.IDENTITY_LOOPBACK_PORT),publicPort=port(e.API_HTTPS_PORT??'443'),privatePort=port(e.IDENTITY_HTTPS_PORT??'8443'),tls=tlsDirectory(e.GATEWAY_TLS_DIR??'/etc/armap/tls/staging');
 if(api===identity||new Set([apiPort,identityPort,publicPort,privatePort]).size!==4||apiPort<1024||identityPort<1024||privatePort<1024)fail();
 const proxy=upstream=>`proxy_pass http://127.0.0.1:${upstream};
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Real-IP "";
        proxy_set_header Forwarded "";
        proxy_set_header Cookie "";
        proxy_cache off;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_next_upstream off;
        proxy_connect_timeout 2s;
        proxy_send_timeout 15s;
        proxy_read_timeout 35s;`;
 const apiLocation=path=>`location ${path} {
        limit_req zone=armap_api_ip burst=20 nodelay;
        limit_conn armap_ip 12;
        limit_conn armap_server 64;
        ${proxy(apiPort)}
    }`;
 return `# Generated staging include; place inside a dedicated nginx http context.
limit_req_zone $binary_remote_addr zone=armap_api_ip:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=armap_identity_ip:10m rate=1r/s;
limit_conn_zone $binary_remote_addr zone=armap_ip:10m;
limit_conn_zone $server_name zone=armap_server:1m;
server {
    listen 0.0.0.0:${publicPort} ssl default_server;
    ssl_reject_handshake on;
    server_name _;
}
server {
    listen 0.0.0.0:${publicPort} ssl;
    server_name ${api};
    ssl_certificate ${tls}/api-fullchain.pem;
    ssl_certificate_key ${tls}/api-key.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_tickets off;
    access_log off;
    error_log stderr crit;
    server_tokens off;
    # Exact Studio framing ceiling; route-specific app limits stay unchanged.
    client_max_body_size ${MAX_STUDIO_UPLOAD_BYTES};
    client_header_timeout 5s;
    client_body_timeout 10s;
    send_timeout 15s;
    limit_req_status 429;
    limit_conn_status 429;
    add_header Strict-Transport-Security "max-age=86400" always;
    if ($host != ${api}) { return 421; }
    ${apiLocation('= /v1/spaces')}
    ${apiLocation('^~ /v1/spaces/')}
    ${apiLocation('= /v1/session')}
    location / { return 404; }
}
server {
    listen ${ip}:${privatePort} ssl default_server;
    ssl_reject_handshake on;
    server_name _;
}
server {
    listen ${ip}:${privatePort} ssl;
    server_name ${identity};
    ssl_certificate ${tls}/identity-fullchain.pem;
    ssl_certificate_key ${tls}/identity-key.pem;
    ssl_client_certificate ${tls}/game-client-ca.pem;
    ssl_verify_client on;
    ssl_verify_depth 2;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_tickets off;
    access_log off;
    error_log stderr crit;
    server_tokens off;
    client_max_body_size 9k;
    client_header_timeout 5s;
    client_body_timeout 5s;
    send_timeout 10s;
    limit_req_status 429;
    limit_conn_status 429;
    if ($host != ${identity}) { return 421; }
    location = /v1/session/exchange {
        if ($request_method != POST) { return 405; }
        limit_req zone=armap_identity_ip burst=5 nodelay;
        limit_conn armap_ip 4;
        limit_conn armap_server 16;
        ${proxy(identityPort)}
    }
    location / { return 404; }
}
`;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{process.stdout.write(renderGateway(process.env))}catch{console.error('INVALID_GATEWAY_CONFIG');process.exitCode=1}}
