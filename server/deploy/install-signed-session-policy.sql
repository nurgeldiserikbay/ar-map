BEGIN;
-- Explicit deployment policy, not a numbered schema migration.
-- Apply on the isolated target DB as trusted ar_map_owner administrator.
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=pg_catalog,ar_map,pg_temp;
-- Only nested calls from exchange_assertion (SECURITY DEFINER owner) need this.
ALTER FUNCTION ar_map.issue_session(text,text,text,text,integer) SECURITY INVOKER;
REVOKE ALL ON FUNCTION ar_map.issue_session(text,text,text,text,integer)
 FROM PUBLIC,ar_map_identity,ar_map_api,ar_map_exchange,ar_map_control CASCADE;
-- Fail closed on custom grants or a changed owner; do not silently strip
-- unknown administrative grants. Operator must investigate before retrying.
DO $$
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM pg_proc p
  WHERE p.oid=to_regprocedure('ar_map.issue_session(text,text,text,text,integer)')
    AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='ar_map_owner')
    AND NOT p.prosecdef
    AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
     WHERE a.privilege_type='EXECUTE' AND a.grantee<>p.proowner)
 ) THEN RAISE EXCEPTION 'unexpected direct issuance privileges'; END IF;
END $$;
COMMIT;
