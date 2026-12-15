#!/usr/bin/env bash
set -euo pipefail
# Disposable CI containers. Match staging runtime restrictions; no network or credentials.
run_cache() {
  docker run --rm -i --network none --read-only --user 1000:1000 \
    --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 \
    --memory 512m --cpus 1 \
    --tmpfs /run/armap-cache:rw,noexec,nosuid,nodev,size=80m,mode=0700,uid=1000,gid=1000 \
    armap:staging node --input-type=module - "$1"
}
run_cache write <<'JS'
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {stat,readdir,writeFile,readFile} from 'node:fs/promises';
import {createFileBlobCache,fileBlobKey} from './src/blob-cache.mjs';
const root='/run/armap-cache';
const s=await stat(root);
assert.equal(process.getuid(),1000);
assert.equal(s.uid,1000);assert.equal(s.gid,1000);assert.equal(s.mode&0o777,0o700);
const mounts=(await readFile('/proc/self/mountinfo','utf8')).split('\n');
const mount=mounts.find(line=>line.split(' ')[4]===root);
assert.ok(mount);
const [fields,fs]=mount.split(' - ');
assert.equal(fs.split(' ')[0],'tmpfs');
for(const option of ['rw','nosuid','nodev','noexec'])assert.ok(fields.split(' ')[5].split(',').includes(option),option);
await assert.rejects(writeFile('/app/server/forbidden-ci-write','x'),{code:'EROFS'});
assert.deepEqual(await readdir(root),[]);
const cache=await createFileBlobCache(root,{maxBytes:8,maxEntries:1});
const bytes=Buffer.from('test');
const meta={spaceId:'s',mapId:'m',revision_id:'r1',bytes:bytes.length,digest:createHash('sha256').update(bytes).digest('hex')};
assert.equal(await cache.get(meta),null);
await cache.put(meta,bytes);
assert.deepEqual(await cache.get(meta),bytes);
assert.equal((await stat(root+'/'+fileBlobKey(meta))).mode&0o777,0o600);
const next={...meta,revision_id:'r2'};
await cache.put(next,bytes);
assert.equal(await cache.get(meta),null);
assert.deepEqual(await cache.get(next),bytes);
assert.equal((await readdir(root)).length,1);
console.log('CACHE_RUNTIME_WRITE_OK');
JS
run_cache fresh <<'JS'
import assert from 'node:assert/strict';
import {readdir} from 'node:fs/promises';
import {createFileBlobCache} from './src/blob-cache.mjs';
const root='/run/armap-cache';
assert.deepEqual(await readdir(root),[]);
await createFileBlobCache(root);
console.log('CACHE_RUNTIME_FRESH_CONTAINER_OK');
JS
