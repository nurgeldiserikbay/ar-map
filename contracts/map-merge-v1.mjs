import {validateMapDraft,MAX_LANDMARKS,MAX_MAP_BYTES} from './map-v1.mjs';
// Reference candidate builder. A supplied rigid transform is independently
// checked against disjoint correspondences; no pose estimation or trust grant.
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const vec=(x,n,m)=>Array.isArray(x)&&x.length===n&&Array.from(x).every(v=>Number.isFinite(v)&&Math.abs(v)<=m);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const norm=a=>Math.hypot(...a);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dist=(a,b)=>norm(sub(a,b));
const reject=code=>({ok:false,code});
const policy=Object.freeze({minFit:6,minHoldout:3,maxMatches:256,minSpanM:0.5,minWidthM:0.15,maxResidualM:0.1,maxRmsM:0.06,maxDescriptorBits:64,duplicateRadiusM:0.08,maxExtensionM:5,maxComparisons:2000000});
export const MAP_MERGE_POLICY_V1=policy;
function transform(p,t,q){
 const v=q.slice(0,3),w=q[3],a=cross(v,p),b=cross(v,a);
 return p.map((x,i)=>x+2*(w*a[i]+b[i])+t[i]);
}
function spread(points){
 const a=points[0];let b=a,span=0;
 for(const p of points){const d=dist(p,a);if(d>span){span=d;b=p}}
 if(span<policy.minSpanM)return false;
 return points.some(p=>norm(cross(sub(b,a),sub(p,a)))/span>=policy.minWidthM);
}
function hamming(a,b){
 let n=0;for(let i=0;i<64;i++){let x=parseInt(a[i],16)^parseInt(b[i],16);while(x){x&=x-1;n++}}return n;
}
const copy=p=>({id:p.id,position:[...p.position],descriptor:p.descriptor,observations:p.observations});
export function buildMergeCandidate({target,source,targetRevision,sourceRevision,transform:pose,matches,namespace}={}){
 if(!validateMapDraft(target).ok||!validateMapDraft(source).ok||!id(targetRevision)||!id(sourceRevision)||!id(namespace)||namespace.length>60)return reject('INVALID_INPUT');
 if(target.spaceId!==source.spaceId||target.mapId===source.mapId||target.frameId===source.frameId)return reject('SCOPE');
 if(target.descriptorAlgorithm&&source.descriptorAlgorithm&&target.descriptorAlgorithm!==source.descriptorAlgorithm)return reject('DESCRIPTOR_ALGORITHM');
 if(!pose||pose.parentFrameId!==target.frameId||pose.childFrameId!==source.frameId||!vec(pose.t,3,2000)||!vec(pose.q,4,1)||Math.abs(norm(pose.q)-1)>1e-6)return reject('TRANSFORM');
 if(!Array.isArray(matches)||matches.length<policy.minFit+policy.minHoldout||matches.length>policy.maxMatches)return reject('MATCH_COUNT');
 const ta=new Map(target.landmarks.map(p=>[p.id,p])),sa=new Map(source.landmarks.map(p=>[p.id,p]));
 const usedT=new Set(),usedS=new Set(),fit=[],holdout=[];
 for(const m of matches){
  if(!m||!['fit','holdout'].includes(m.kind)||!id(m.targetId)||!id(m.sourceId)||usedT.has(m.targetId)||usedS.has(m.sourceId))return reject('MATCH_DUPLICATE');
  const a=ta.get(m.targetId),b=sa.get(m.sourceId);if(!a||!b)return reject('MATCH_UNKNOWN');
  usedT.add(a.id);usedS.add(b.id);
  if(a.descriptor!==null&&b.descriptor!==null&&hamming(a.descriptor,b.descriptor)>policy.maxDescriptorBits)return reject('DESCRIPTOR_MISMATCH');
  const r=dist(a.position,transform(b.position,pose.t,pose.q));
  if(!Number.isFinite(r)||r>policy.maxResidualM)return reject('RESIDUAL');
  (m.kind==='fit'?fit:holdout).push({a:a.position,b:b.position,r});
 }
 if(fit.length<policy.minFit||holdout.length<policy.minHoldout)return reject('MATCH_COUNT');
 for(const group of [fit,holdout]){
  if(!spread(group.map(x=>x.a))||!spread(group.map(x=>x.b)))return reject('DEGENERATE');
  if(Math.sqrt(group.reduce((s,x)=>s+x.r*x.r,0)/group.length)>policy.maxRmsM)return reject('RESIDUAL');
 }
 // Preserve every target landmark exactly; do not average correlated samples.
 // Skip nearby unmatched points conservatively; no cross-frame ID matching.
 const result=target.landmarks.map(copy),ids=new Set(ta.keys()),grid=new Map();
 const cell=p=>p.map(x=>Math.floor(x/policy.duplicateRadiusM));
 const insert=p=>{const k=cell(p.position).join(',');const list=grid.get(k)??[];list.push(p.position);grid.set(k,list)};
 for(const p of result)insert(p);
 let comparisons=0,added=0,near=0,outside=0;
 const supports=[...fit,...holdout].map(x=>x.b);
 // Deterministic order for ID assignment and near-duplicate selection.
 const sorted=[...source.landmarks].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 for(const p of sorted){
  if(usedS.has(p.id))continue;
  if(!supports.some(s=>dist(s,p.position)<=policy.maxExtensionM)){outside++;continue}
  const position=transform(p.position,pose.t,pose.q);
  if(!vec(position,3,1000))return reject('POSITION');
  const [x,y,z]=cell(position);let duplicate=false;
  scan:for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
   for(const other of grid.get([x+i,y+j,z+k].join(','))??[]){
    if(++comparisons>policy.maxComparisons)return reject('CAPACITY');
    if(dist(position,other)<=policy.duplicateRadiusM){duplicate=true;break scan}
   }
  }
  if(duplicate){near++;continue}
  if(result.length>=MAX_LANDMARKS)return reject('CAPACITY');
  const newId=namespace+'_'+String(added+1);
  if(ids.has(newId))return reject('ID_COLLISION');
  const next={id:newId,position,descriptor:p.descriptor,observations:p.observations};
  result.push(next);ids.add(newId);insert(next);added++;
 }
 if(!added)return reject('NO_EXTENSION');
 const draft={schema:1,spaceId:target.spaceId,mapId:target.mapId,baseRevision:targetRevision,frameId:target.frameId,convention:'RH_Y_UP',producer:target.producer==='synthetic'||source.producer==='synthetic'?'synthetic':'device',descriptorAlgorithm:target.descriptorAlgorithm??source.descriptorAlgorithm,landmarks:result};
 if(!validateMapDraft(draft).ok||new TextEncoder().encode(JSON.stringify(draft)).length>MAX_MAP_BYTES)return reject('CAPACITY');
 const rms=g=>Math.sqrt(g.reduce((s,x)=>s+x.r*x.r,0)/g.length);
 return {ok:true,draft,report:{targetRevision,sourceRevision,sourceMapId:source.mapId,sourceFrameId:source.frameId,fitCount:fit.length,holdoutCount:holdout.length,fitRmsM:rms(fit),holdoutRmsM:rms(holdout),matched:usedS.size,added,nearDuplicatesSkipped:near,outsideSupportSkipped:outside,reviewRequired:true,calibrated:false}};
}
