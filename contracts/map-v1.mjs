// Dependency-free semantic validator for JSON-decoded drafts.
// Caller must bound raw bytes and reject duplicate JSON keys before parsing.
export const MAX_MAP_BYTES = 10 * 1024 * 1024;
export const MAX_LANDMARKS = 10000;
const id = x => typeof x === 'string' && x.length >= 1 && x.length <= 80 && !/[^A-Za-z0-9_-]/.test(x);
const obj = x => x !== null && typeof x === 'object' && !Array.isArray(x) && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const exact = (x, keys) => obj(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
const fail = code => ({ok:false,code});
export function validateMapDraft(d) {
 if (!exact(d,['schema','spaceId','mapId','baseRevision','frameId','convention','producer','descriptorAlgorithm','landmarks'])) return fail('SHAPE');
 if (d.schema !== 1 || d.convention !== 'RH_Y_UP') return fail('VERSION');
 if (![d.spaceId,d.mapId,d.frameId].every(id) || !(d.baseRevision === null || id(d.baseRevision))) return fail('ID');
 if (!['device','synthetic'].includes(d.producer) || ![null,'brief256-v1'].includes(d.descriptorAlgorithm)) return fail('PRODUCER');
 if (!Array.isArray(d.landmarks) || d.landmarks.length < 1 || d.landmarks.length > MAX_LANDMARKS) return fail('LIMIT');
 const seen = new Set();
 for (const p of d.landmarks) {
  if (!exact(p,['id','position','descriptor','observations']) || !id(p.id)) return fail('LANDMARK');
  if (seen.has(p.id)) return fail('DUPLICATE');
  seen.add(p.id);
  if (!Array.isArray(p.position) || p.position.length !== 3 || ![0,1,2].every(i=>Number.isFinite(p.position[i]) && Math.abs(p.position[i])<=1000)) return fail('POSITION');
  if (!Number.isInteger(p.observations) || p.observations<1 || p.observations>1000000) return fail('OBSERVATIONS');
  if (p.descriptor !== null && (d.descriptorAlgorithm === null || typeof p.descriptor !== 'string' || p.descriptor.length !== 64 || /[^0-9a-f]/.test(p.descriptor))) return fail('DESCRIPTOR');
 }
 return {ok:true};
}
// Pure precondition only. Must execute inside transactional DB write with auth,
// candidate acceptance, immutable revision insert and audit; not a security boundary.
export function checkPublishPrecondition(head, expected, draft) {
 if (!validateMapDraft(draft).ok) return fail('INVALID_DRAFT');
 if (draft.producer !== 'device') return fail('SYNTHETIC');
 if (!exact(expected,['revision','generation']) || !Number.isSafeInteger(expected.generation) || expected.generation<0) return fail('PRECONDITION');
 if (!head) return expected.revision===null && expected.generation===0 && draft.baseRevision===null ? {ok:true} : fail('STALE');
 if (head.spaceId!==draft.spaceId || head.mapId!==draft.mapId) return fail('SCOPE');
 if (head.revision!==expected.revision || head.generation!==expected.generation || draft.baseRevision!==head.revision) return fail('STALE');
 if (head.frameId!==draft.frameId) return fail('FRAME_CHANGE');
 return {ok:true};
}
