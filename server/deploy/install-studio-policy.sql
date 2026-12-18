BEGIN;
-- Explicit operator action, not a migration or startup side effect.
-- Run only on an accepted isolated/staging database, with writers drained.
DO $$
BEGIN
 IF (SELECT count(*) FROM ar_map_deploy.migrations WHERE version IN ('022_studio.sql','023_studio_revision_history.sql'))<>2 THEN
  RAISE EXCEPTION 'tracked Studio migration missing';
 END IF;
END $$;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=pg_catalog,ar_map,pg_temp;
DO $$
DECLARE f text; t text; p record; c record; r text;
 owner_id oid:=(SELECT oid FROM pg_roles WHERE rolname='ar_map_owner');
 api_id oid:=(SELECT oid FROM pg_roles WHERE rolname='ar_map_api');
BEGIN
 IF runtime_schema_version() IS DISTINCT FROM 21 THEN RAISE EXCEPTION 'database not ready'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc q WHERE q.oid=to_regprocedure('ar_map.issue_session(text,text,text,text,integer)')
  AND q.proowner=owner_id AND NOT q.prosecdef
  AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(q.proacl,acldefault('f',q.proowner))) a WHERE a.privilege_type='EXECUTE' AND a.grantee<>owner_id))
 THEN RAISE EXCEPTION 'signed session policy required'; END IF;
 FOREACH t IN ARRAY ARRAY['studio_tasks','studio_receipts'] LOOP
  SELECT q.* INTO c FROM pg_class q JOIN pg_namespace n ON n.oid=q.relnamespace WHERE n.nspname='ar_map' AND q.relname=t AND q.relkind='r';
  IF NOT FOUND OR c.relowner<>owner_id OR EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>owner_id)
   OR EXISTS(SELECT 1 FROM pg_attribute x CROSS JOIN LATERAL aclexplode(x.attacl) a WHERE x.attrelid=c.oid AND a.grantee<>owner_id)
  THEN RAISE EXCEPTION 'unexpected Studio table ACL'; END IF;
  FOREACH r IN ARRAY ARRAY['ar_map_api','ar_map_identity','ar_map_exchange','ar_map_control'] LOOP
   IF has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') THEN RAISE EXCEPTION 'unexpected effective Studio table access'; END IF;
  END LOOP;
 END LOOP;
 FOREACH f IN ARRAY ARRAY['studio_assign(text,text,text,text,text,text,text,bigint)','studio_cancel(text,text,text,text)','studio_submit(text,text,text,text,text,text,jsonb,text,bytea)','studio_list_tasks(text,text,text,text)','studio_review_payload(text,text,text,text)','studio_list_workers(text,text,text,text,integer)','studio_revision_history(text,text,text)'] LOOP
  SELECT q.* INTO p FROM pg_proc q WHERE q.oid=to_regprocedure('ar_map.'||f);
  IF NOT FOUND OR p.proowner<>owner_id OR NOT p.prosecdef OR NOT coalesce(p.proconfig @> ARRAY['search_path=pg_catalog, ar_map, pg_temp'],false)
   OR EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' AND (a.grantee NOT IN (owner_id,api_id) OR (a.grantee=api_id AND a.is_grantable)))
  THEN RAISE EXCEPTION 'unexpected Studio routine ACL or definition'; END IF;
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION
 ar_map.studio_assign(text,text,text,text,text,text,text,bigint),
 ar_map.studio_cancel(text,text,text,text),
 ar_map.studio_submit(text,text,text,text,text,text,jsonb,text,bytea),
 ar_map.studio_list_tasks(text,text,text,text),
 ar_map.studio_review_payload(text,text,text,text),
 ar_map.studio_list_workers(text,text,text,text,integer),
 ar_map.studio_revision_history(text,text,text)
 TO ar_map_api;
-- Also check effective rights (including inherited roles), after the grant.
DO $$
DECLARE f text; r text;
BEGIN
 FOREACH f IN ARRAY ARRAY['studio_assign(text,text,text,text,text,text,text,bigint)','studio_cancel(text,text,text,text)','studio_submit(text,text,text,text,text,text,jsonb,text,bytea)','studio_list_tasks(text,text,text,text)','studio_review_payload(text,text,text,text)','studio_list_workers(text,text,text,text,integer)','studio_revision_history(text,text,text)'] LOOP
  IF NOT has_function_privilege('ar_map_api','ar_map.'||f,'EXECUTE') THEN RAISE EXCEPTION 'Studio grant missing'; END IF;
  FOREACH r IN ARRAY ARRAY['ar_map_identity','ar_map_exchange','ar_map_control'] LOOP
   IF has_function_privilege(r,'ar_map.'||f,'EXECUTE') THEN RAISE EXCEPTION 'unexpected inherited Studio grant'; END IF;
  END LOOP;
 END LOOP;
END $$;
COMMIT;
