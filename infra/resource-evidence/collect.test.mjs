import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSnapshot} from './collect.mjs';
import {createMetrics} from '../../server/src/metrics.mjs';
const raw=service=>createMetrics({service}).render({pool:{totalCount:4,idleCount:2,waitingCount:1},delay:{percentile:()=>20000000}});
test('accepts actual server metric exposition for both services',()=>{for(const service of ['api','identity']){const s=parseSnapshot(raw(service),service);assert.equal(s.service,service);assert.deepEqual(s.pool,{total:4,idle:2,waiting:1});assert.equal(s.lifetimeEventLoopP99Seconds,.02);assert.ok(s.rssBytes>0);}});
test('rejects missing, duplicate, malformed or mismatched required metrics',()=>{const r=raw('api');for(const value of [r.replace(/^armap_uptime_seconds .*\n/m,''),r+'armap_http_active 0\n',r.replace(/^armap_http_active .*$/m,'armap_http_active NaN'),r.replace(/^armap_http_active .*$/m,'armap_http_active 0.5'),r.replace('service="api"','service="identity"'),r.replace('state="idle"} 2','state="idle"} 5'),r+'x'.repeat(262145)])assert.throws(()=>parseSnapshot(value,'api'),/^Error: INVALID_METRICS_SNAPSHOT$/);});
test('unrelated metric labels and data are never copied into report',()=>{const s=parseSnapshot(raw('api')+'unrelated{token="private-value"} 1\n','api');assert.equal(JSON.stringify(s).includes('private-value'),false);});
