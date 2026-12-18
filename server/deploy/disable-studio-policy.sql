BEGIN;
-- Disable routes and drain all API writers before revoking privileges.
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=pg_catalog,ar_map,pg_temp;
REVOKE EXECUTE ON FUNCTION
 ar_map.studio_assign(text,text,text,text,text,text,text,bigint),
 ar_map.studio_cancel(text,text,text,text),
 ar_map.studio_submit(text,text,text,text,text,text,jsonb,text,bytea),
 ar_map.studio_list_tasks(text,text,text,text),
 ar_map.studio_review_payload(text,text,text,text),
 ar_map.studio_list_workers(text,text,text,text,integer),
 ar_map.studio_revision_history(text,text,text)
 FROM ar_map_api RESTRICT;
DO $$
DECLARE f text; r text; p record;
BEGIN
 FOREACH f IN ARRAY ARRAY['studio_assign(text,text,text,text,text,text,text,bigint)','studio_cancel(text,text,text,text)','studio_submit(text,text,text,text,text,text,jsonb,text,bytea)','studio_list_tasks(text,text,text,text)','studio_review_payload(text,text,text,text)','studio_list_workers(text,text,text,text,integer)','studio_revision_history(text,text,text)'] LOOP
  SELECT q.* INTO p FROM pg_proc q WHERE q.oid=to_regprocedure('ar_map.'||f);
  IF NOT FOUND OR EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' AND a.grantee<>p.proowner)
  THEN RAISE EXCEPTION 'unexpected Studio routine ACL; investigate before reopening'; END IF;
  FOREACH r IN ARRAY ARRAY['ar_map_api','ar_map_identity','ar_map_exchange','ar_map_control'] LOOP
   IF has_function_privilege(r,p.oid,'EXECUTE') THEN RAISE EXCEPTION 'unexpected inherited Studio access'; END IF;
  END LOOP;
 END LOOP;
END $$;
COMMIT;
