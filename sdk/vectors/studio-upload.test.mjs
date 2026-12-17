// The Unity SDK's Studio upload (sdk/unity CoreTests/StudioUploadTests.cs writes studio-upload-v0.bin) decoded by the
// server's own decoder and manifest helpers, so the C# producer and the server contract cannot drift apart.
// Run: node --test sdk/vectors/studio-upload.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decodeStudioUpload} from '../../server/studio/upload.mjs';
import {verifyStudioCaptureBinding} from '../../contracts/studio-capture-v1.mjs';
import {studioManifestDigest} from '../../contracts/studio-task-v1.mjs';

const golden=readFileSync(new URL('./studio-upload-v0.bin',import.meta.url));

test('server decodes the Unity Studio upload',()=>{
 const {manifest,body}=decodeStudioUpload(Buffer.from(golden));
 assert.equal(manifest.captureId,'cap-golden');
 assert.equal(manifest.platform,'unity-android');
 assert.equal(manifest.provider,'arcore');
 assert.equal(manifest.baseRevision,'rev-7');
 assert.equal(manifest.generation,3);
 assert.deepEqual(manifest.quality,{frames:2400,trackingFrames:2210,landmarks:3,coverage:0.625,positionSigmaM:0.04,calibrated:true});
 const draft=JSON.parse(body.toString('utf8'));
 const ctx={taskId:'task-1',spaceId:'space-1',mapId:'room-1',frameId:'frame-1',baseRevision:'rev-7',generation:3};
 assert.equal(verifyStudioCaptureBinding(manifest,draft,body,ctx).reviewRequired,true);
 assert.match(studioManifestDigest(manifest),/^[a-f0-9]{64}$/);
});

const status=fn=>{try{fn();return 0}catch(e){return e.status??-1}};

test('server refuses changed Unity uploads',()=>{
 const n=golden.readUInt32BE(0);
 // One descriptor digit changed (still a valid draft): digest no longer matches.
 const at=golden.indexOf('efbeadde');assert.ok(at>4+n);
 const changed=Buffer.from(golden);changed[at]='d'.charCodeAt(0);
 assert.equal(status(()=>decodeStudioUpload(changed)),422);
 // Length prefix past the manifest: malformed JSON or size.
 const longer=Buffer.from(golden);longer.writeUInt32BE(n+1,0);
 assert.notEqual(status(()=>decodeStudioUpload(longer)),0);
 // Map cut off.
 assert.notEqual(status(()=>decodeStudioUpload(golden.subarray(0,golden.length-10))),0);
 // Unchanged bytes still decode.
 assert.equal(status(()=>decodeStudioUpload(Buffer.from(golden))),0);
});
