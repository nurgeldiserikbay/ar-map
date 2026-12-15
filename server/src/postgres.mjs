import pg from 'pg';
const {Pool}=pg;
const local=new Set(['localhost','127.0.0.1','[::1]']);
export function poolConfig(url,{max=8}={}){
 const u=new URL(url);
 if(!['postgres:','postgresql:'].includes(u.protocol)||!u.username||!u.password||!u.hostname||u.pathname.length<2||u.search||u.hash||!Number.isInteger(max)||max<1||max>32)throw Error('INVALID_DATABASE_CONFIG');
 return {host:u.hostname.replace(/^\[|\]$/g,''),port:u.port?Number(u.port):5432,user:decodeURIComponent(u.username),password:decodeURIComponent(u.password),database:decodeURIComponent(u.pathname.slice(1)),ssl:local.has(u.hostname)?false:{rejectUnauthorized:true},max,connectionTimeoutMillis:3000,idleTimeoutMillis:10000,statement_timeout:5000,lock_timeout:3000,query_timeout:6500,application_name:'ar-map'};
}
export function createDbPool(url,options){
 const pool=new Pool(poolConfig(url,options));
 // Never log connection strings, SQL parameters or driver error details.
 pool.on('error',()=>console.error('AR_MAP_DB_IDLE_ERROR'));
 return pool;
}
export async function verifyDbRole(pool,expected){
 if(!['ar_map_api','ar_map_identity'].includes(expected))throw Error('INVALID_ROLE');
 const forbidden=expected==='ar_map_api'?'ar_map_identity':'ar_map_api';
 const r=await pool.query(`SELECT current_user=session_user AS direct_login,
 pg_has_role(current_user,$1,'USAGE') AS allowed,
 pg_has_role(current_user,$2,'MEMBER') AS other_role,
 pg_has_role(current_user,'ar_map_owner','MEMBER') AS owner_role,
 EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname='ar_map_control' AND pg_has_role(current_user,p.oid,'MEMBER')) AS control_role,
 EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname='ar_map_exchange' AND pg_has_role(current_user,p.oid,'MEMBER')) AS exchange_role,
 (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS elevated,
 EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ar_map' AND c.relkind IN ('r','p') AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) AS direct_table
 FROM pg_roles WHERE rolname=current_user`,[expected,forbidden]);
 const a=r.rows[0];
 if(r.rows.length!==1||!a.direct_login||!a.allowed||a.other_role||a.owner_role||a.control_role||a.exchange_role||a.elevated||a.direct_table)throw Error('UNSAFE_DATABASE_ROLE');
}

export async function verifyExchangeRole(pool){
 const r=await pool.query(`SELECT current_user=session_user AS direct_login,
 pg_has_role(current_user,'ar_map_exchange','USAGE') AS allowed,
 EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname IN ('ar_map_owner','ar_map_api','ar_map_identity','ar_map_control') AND pg_has_role(current_user,p.oid,'MEMBER')) AS other_role,
 (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS elevated,
 EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ar_map' AND c.relkind IN ('r','p') AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) AS direct_table
 FROM pg_roles WHERE rolname=current_user`);
 const a=r.rows[0];if(r.rows.length!==1||!a.direct_login||!a.allowed||a.other_role||a.elevated||a.direct_table)throw Error('UNSAFE_DATABASE_ROLE');
}

// Audit P2-1: require actual owner-only invoker ACL, not just role membership.
// This catches direct grants and NOINHERIT/SET ROLE paths. Owner/admin is trusted.
export async function verifyNoDirectIssuance(pool){
 const r=await pool.query(`SELECT CASE WHEN EXISTS(
 SELECT 1 FROM pg_proc p
 WHERE p.oid=to_regprocedure('ar_map.issue_session(text,text,text,text,integer)')
 AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='ar_map_owner')
 AND NOT p.prosecdef
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE a.privilege_type='EXECUTE' AND a.grantee<>p.proowner)
 ) THEN 0 ELSE 1 END::int AS n`);
 if(r.rows.length!==1||r.rows[0].n!==0)throw Error('DIRECT_ISSUANCE_ENABLED');
}
