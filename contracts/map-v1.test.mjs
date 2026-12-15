import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateMapDraft,checkPublishPrecondition} from './map-v1.mjs';
const draft=()=>({schema:1,spaceId:'s',mapId:'m',baseRevision:null,frameId:'f',convention:'RH_Y_UP',producer:'device',descriptorAlgorithm:null,landmarks:[{id:'p1',position:[1,2,3],descriptor:null,observations:2}]});
test('valid geometry draft',()=>assert.deepEqual(validateMapDraft(draft()),{ok:true}));
test('unknown fields and raw image forbidden',()=>{const d=draft();d.image='raw';assert.equal(validateMapDraft(d).code,'SHAPE')});
test('duplicate landmarks',()=>{const d=draft();d.landmarks.push({...d.landmarks[0]});assert.equal(validateMapDraft(d).code,'DUPLICATE')});
test('invalid positions',()=>{for(const x of [NaN,Infinity,1001,'1',null]){const d=draft();d.landmarks[0].position[0]=x;assert.equal(validateMapDraft(d).code,'POSITION')}});
test('descriptor compatibility',()=>{const d=draft();d.landmarks[0].descriptor='ab'.repeat(32);assert.equal(validateMapDraft(d).code,'DESCRIPTOR');d.descriptorAlgorithm='brief256-v1';assert.equal(validateMapDraft(d).ok,true);d.landmarks[0].descriptor='AB'.repeat(32);assert.equal(validateMapDraft(d).code,'DESCRIPTOR')});
test('bounded counts and IDs',()=>{const d=draft();d.landmarks[0].observations=0;assert.equal(validateMapDraft(d).code,'OBSERVATIONS');d.spaceId='s\n';assert.equal(validateMapDraft(d).code,'ID')});
test('new map',()=>assert.equal(checkPublishPrecondition(null,{revision:null,generation:0},draft()).ok,true));
test('scope, stale head, ABA and frame migration',()=>{const d=draft();d.baseRevision='r1';const h={spaceId:'s',mapId:'m',frameId:'f',revision:'r1',generation:3};const e={revision:'r1',generation:3};assert.equal(checkPublishPrecondition(h,e,d).ok,true);assert.equal(checkPublishPrecondition(h,{...e,generation:1},d).code,'STALE');assert.equal(checkPublishPrecondition(h,e,{...d,spaceId:'other'}).code,'SCOPE');assert.equal(checkPublishPrecondition(h,e,{...d,frameId:'new'}).code,'FRAME_CHANGE')});
test('synthetic not publishable',()=>assert.equal(checkPublishPrecondition(null,{revision:null,generation:0},{...draft(),producer:'synthetic'}).code,'SYNTHETIC'));

// Exercise the actual schema regexes, not copies of their source.
test('wire schema patterns agree with semantic validation on string boundaries',()=>{
 const schema=JSON.parse(readFileSync(new URL('../schemas/map-draft-v1.schema.json',import.meta.url),'utf8'));
 const idSchema=schema.$defs.id;
 const descriptorSchema=schema.properties.landmarks.items.properties.descriptor.anyOf[1];
 const accepts=(rule,s)=>[...s].length>=rule.minLength&&[...s].length<=rule.maxLength&&new RegExp(rule.pattern,'u').test(s);
 for(const s of ['s','A_0-','a'.repeat(80),'','a'.repeat(81),'s\n','s\r','s\r\n','s\u2028','s\u2029','s\u0000','s ','é','😀']){
  const d=draft();d.spaceId=s;assert.equal(accepts(idSchema,s),validateMapDraft(d).ok,JSON.stringify(s));
 }
 for(const s of ['ab'.repeat(32),'0'.repeat(63),'0'.repeat(65),'AB'.repeat(32),'a'.repeat(64)+'\n','a'.repeat(64)+'\r','a'.repeat(64)+'\u2028','a'.repeat(63)+'g']){
  const d=draft();d.descriptorAlgorithm='brief256-v1';d.landmarks[0].descriptor=s;assert.equal(accepts(descriptorSchema,s),validateMapDraft(d).ok,JSON.stringify(s));
 }
});
