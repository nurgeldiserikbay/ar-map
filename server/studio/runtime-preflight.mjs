// Fail-closed startup audit for the Studio adapters. Does not grant any privileges.
import {verifyDbRole,verifyNoDirectIssuance} from '../src/postgres.mjs';
import {SCHEMA_VERSION} from '../src/readiness.mjs';
export const studioSignatures=Object.freeze([
 'studio_assign(text,text,text,text,text,text,text,bigint)',
 'studio_cancel(text,text,text,text)',
 'studio_list_tasks(text,text,text,text)',
 'studio_submit(text,text,text,text,text,text,jsonb,text,bytea)',
 'studio_review_payload(text,text,text,text)',
 'studio_list_workers(text,text,text,text,integer)',
 'studio_revision_history(text,text,text)'
].map(x=>'ar_map.'+x));
export async function verifyStudioRuntime(db){
 await verifyDbRole(db,'ar_map_api');
 await verifyNoDirectIssuance(db);
 const r=await db.query(`
 WITH required AS (
  SELECT to_regprocedure(s) AS oid FROM unnest($1::text[]) s
 ), roles AS (
  SELECT (SELECT oid FROM pg_roles WHERE rolname='ar_map_owner') AS owner_id,
         (SELECT oid FROM pg_roles WHERE rolname='ar_map_api') AS api_id
 ), checked AS (
  SELECT p.oid IS NOT NULL AND p.proowner=roles.owner_id AND p.prosecdef
   AND coalesce(p.proconfig @> ARRAY['search_path=pg_catalog, ar_map, pg_temp'],false)
   AND has_function_privilege(current_user,p.oid,'EXECUTE')
   AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
              WHERE a.grantee=roles.api_id AND a.privilege_type='EXECUTE' AND NOT a.is_grantable)
   AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                  WHERE a.privilege_type='EXECUTE' AND (a.grantee NOT IN (roles.owner_id,roles.api_id) OR (a.grantee=roles.api_id AND a.is_grantable)))
   AND NOT EXISTS(SELECT 1 FROM pg_roles x WHERE x.rolname IN ('ar_map_identity','ar_map_exchange','ar_map_control') AND has_function_privilege(x.oid,p.oid,'EXECUTE')) AS ok
  FROM required LEFT JOIN pg_proc p ON p.oid=required.oid CROSS JOIN roles
 ), tables AS (
  SELECT c.oid,c.relowner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='ar_map' AND c.relname IN ('studio_tasks','studio_receipts') AND c.relkind='r'
 )
 SELECT ar_map.runtime_schema_version()=$2 AS ready,
  (SELECT count(*)=cardinality($1::text[]) AND bool_and(ok IS TRUE) FROM checked) AS routines,
  (SELECT count(*)=2 AND bool_and(t.relowner=roles.owner_id AND NOT EXISTS(
    SELECT 1 FROM pg_roles x WHERE x.rolname IN ('ar_map_api','ar_map_identity','ar_map_exchange','ar_map_control')
    AND (has_table_privilege(x.oid,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_any_column_privilege(x.oid,t.oid,'SELECT,INSERT,UPDATE,REFERENCES'))))
    FROM tables t CROSS JOIN roles) AS tables
 `,[studioSignatures,SCHEMA_VERSION]);
 const row=r.rows?.[0];
 if(r.rows?.length!==1||row.ready!==true||row.routines!==true||row.tables!==true)throw Error('STUDIO_RUNTIME_NOT_READY');
}
