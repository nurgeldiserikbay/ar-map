// Trusted operator adapter, not an HTTP endpoint. Never accept user claims as policy.
const id=x=>typeof x==='string'&&x.length>=1&&x.length<=80&&!/[^A-Za-z0-9_-]/.test(x);
const invalid=()=>{throw Error('INVALID_CONTROL_REQUEST')};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export async function verifyControlLogin(db){
 const r=await db.query(`SELECT current_user=session_user AS direct_login,
 pg_has_role(current_user,'ar_map_control','USAGE') AS allowed,
 EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname IN ('ar_map_owner','ar_map_api','ar_map_identity','ar_map_exchange') AND pg_has_role(current_user,p.oid,'MEMBER')) AS other_role,
 (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS elevated,
 EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ar_map' AND c.relkind IN ('r','p') AND has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')) AS direct_table
 FROM pg_roles WHERE rolname=current_user`);
 const a=r.rows?.[0];if(r.rows?.length!==1||a.direct_login!==true||a.allowed!==true||a.other_role!==false||a.elevated!==false||a.direct_table!==false)throw Error('UNSAFE_CONTROL_LOGIN');
}
export function controlOperation(request){
 if(!request||!id(request.projectId))invalid();
 const {action,projectId,actorId,childMode,adultWriteConsent,confirm}=request;
 switch(action){
  case 'project-create':
   if(!exact(request,['action','projectId']))invalid();
   return {sql:'SELECT ar_map.control_create_project($1)',params:[projectId]};
  case 'actor-create':case 'actor-policy':
   if(!exact(request,['action','projectId','actorId','childMode','adultWriteConsent'])||!id(actorId)||typeof childMode!=='boolean'||typeof adultWriteConsent!=='boolean'||childMode&&adultWriteConsent)invalid();
   return {sql:'SELECT ar_map.control_set_actor($1,$2,$3,$4,$5)',params:[projectId,actorId,childMode,adultWriteConsent,action==='actor-create']};
  case 'actor-revoke':
   if(!exact(request,['action','projectId','actorId','confirm'])||!id(actorId)||confirm!==projectId+'/'+actorId)invalid();
   return {sql:'SELECT ar_map.control_revoke_actor($1,$2)',params:[projectId,actorId]};
  case 'project-revoke':
   if(!exact(request,['action','projectId','confirm'])||confirm!==projectId)invalid();
   return {sql:'SELECT ar_map.control_revoke_project($1)',params:[projectId]};
  default:invalid();
 }
}
export async function executeControl(db,request){
 const {sql,params}=controlOperation(request);
 await verifyControlLogin(db);
 try{await db.query(sql,params)}
 catch(e){
  // No SQL detail, IDs or connection strings in public operator diagnostics.
  const code=e?.code;throw Error(code==='23505'?'CONTROL_CONFLICT':code==='42501'?'CONTROL_DENIED':code==='22023'?'INVALID_CONTROL_REQUEST':['40001','40P01','55P03'].includes(code)?'CONTROL_RETRYABLE':'CONTROL_FAILED');
 }
 return {status:'applied',action:request.action};
}
