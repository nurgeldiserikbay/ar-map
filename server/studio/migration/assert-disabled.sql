\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=pg_catalog,ar_map,pg_temp;
DO $$
DECLARE t text; f text; r text; p record;
BEGIN
 IF runtime_schema_version() IS DISTINCT FROM 21 THEN RAISE EXCEPTION 'base readiness changed'; END IF;
 FOREACH t IN ARRAY ARRAY['studio_tasks','studio_receipts'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ar_map' AND c.relname=t AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname='ar_map_owner') AND c.relkind='r') THEN RAISE EXCEPTION 'missing studio table'; END IF;
  FOREACH r IN ARRAY ARRAY['ar_map_api','ar_map_identity','ar_map_exchange','ar_map_control'] LOOP
   IF has_table_privilege(r,'ar_map.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r,'ar_map.'||t,'SELECT,INSERT,UPDATE,REFERENCES') THEN RAISE EXCEPTION 'unexpected studio table grant'; END IF;
  END LOOP;
 END LOOP;
 FOREACH f IN ARRAY ARRAY['studio_assign(text,text,text,text,text,text,text,bigint)','studio_cancel(text,text,text,text)','studio_submit(text,text,text,text,text,text,jsonb,text,bytea)','studio_list_tasks(text,text,text,text)','studio_review_payload(text,text,text,text)','studio_list_workers(text,text,text,text,integer)','studio_revision_history(text,text,text)'] LOOP
  SELECT q.* INTO p FROM pg_proc q WHERE q.oid=to_regprocedure('ar_map.'||f);
  IF NOT FOUND OR NOT p.prosecdef OR p.proowner<>(SELECT oid FROM pg_roles WHERE rolname='ar_map_owner') OR NOT coalesce(p.proconfig @> ARRAY['search_path=pg_catalog, ar_map, pg_temp'],false) THEN RAISE EXCEPTION 'unsafe studio function: %',f; END IF;
  IF EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' AND a.grantee<>p.proowner) THEN RAISE EXCEPTION 'unexpected studio execute ACL'; END IF;
  FOREACH r IN ARRAY ARRAY['ar_map_api','ar_map_identity','ar_map_exchange','ar_map_control'] LOOP
   IF has_function_privilege(r,p.oid,'EXECUTE') THEN RAISE EXCEPTION 'unexpected effective studio grant'; END IF;
  END LOOP;
 END LOOP;
 IF has_function_privilege('ar_map_api','ar_map.issue_session(text,text,text,text,integer)','EXECUTE') OR has_function_privilege('ar_map_exchange','ar_map.issue_session(text,text,text,text,integer)','EXECUTE') THEN RAISE EXCEPTION 'signed policy regressed'; END IF;
 IF EXISTS(SELECT 1 FROM studio_tasks) OR EXISTS(SELECT 1 FROM studio_receipts) THEN RAISE EXCEPTION 'unexpected studio data'; END IF;
END $$;
ROLLBACK;
\echo STUDIO_DISABLED_ACL_OK
