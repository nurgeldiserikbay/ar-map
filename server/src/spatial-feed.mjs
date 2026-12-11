import {IngestionError} from './ingestion.mjs';
const fail=(s,c)=>{throw new IngestionError(s,c)};
const decimal=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
export async function spatialFeed({db,digest,spaceId,mapId,params}){
 for(const k of params.keys())if(!['generation','cursor','limit'].includes(k)||params.getAll(k).length!==1)fail(400,'REQUEST');
 const generation=params.get('generation'),cursor=params.get('cursor'),raw=params.get('limit')??'50';
 if((generation===null)!==(cursor===null)||generation!==null&&(!decimal(generation)||!decimal(cursor))||!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100)fail(400,'REQUEST');
 let r;try{r=await db.query('SELECT ar_map.read_spatial_feed($1,$2,$3,$4,$5,$6) AS feed',[digest,spaceId,mapId,generation,cursor,Number(raw)])}
 catch(e){if(e.code==='42501')fail(403,'ACCESS_DENIED');if(e.code==='P0002')fail(404,'NOT_FOUND');if(e.code==='22023')fail(400,'REQUEST');fail(503,'UNAVAILABLE')}
 const f=r.rows[0]?.feed;
 if(r.rows.length!==1||!f||!['ok','reset'].includes(f.status)||!(f.mapRevision===null||id(f.mapRevision))||!id(f.frameId)||!decimal(f.generation)||!decimal(f.cursor)||typeof f.hasMore!=='boolean'||!Array.isArray(f.events)||f.events.length>Number(raw))fail(503,'INTEGRITY');
 if(f.status==='reset'){
  if(f.events.length||f.hasMore)fail(503,'INTEGRITY');
 }else{
  if(generation===null||f.generation!==generation)fail(503,'INTEGRITY');
  let previous=BigInt(cursor);
  for(const e of f.events){if(!decimal(e.cursor)||BigInt(e.cursor)!==previous+1n||!id(e.anchorId)||!decimal(e.anchorVersion)||e.anchorVersion==='0'||!['create','update','delete'].includes(e.kind))fail(503,'INTEGRITY');previous=BigInt(e.cursor)}
  if(previous!==BigInt(f.cursor)||f.hasMore&&!f.events.length)fail(503,'INTEGRITY');
 }
 return {status:f.status,mapRevision:f.mapRevision,frameId:f.frameId,generation:f.generation,cursor:f.cursor,hasMore:f.hasMore,events:f.events.map(e=>({cursor:e.cursor,anchorId:e.anchorId,anchorVersion:e.anchorVersion,kind:e.kind}))};
}
