BEGIN;
-- Cluster roles must be provisioned by a trusted database administrator.
CREATE ROLE ar_map_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE ar_map_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE ar_map_identity NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER SCHEMA ar_map OWNER TO ar_map_owner;
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ar_map' AND c.relkind='r'
 LOOP EXECUTE format('ALTER TABLE ar_map.%I OWNER TO ar_map_owner',r.relname); END LOOP;
 FOR r IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ar_map'
 LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO ar_map_owner',r.signature); END LOOP;
END $$;
REVOKE ALL ON SCHEMA ar_map FROM PUBLIC,ar_map_api,ar_map_identity;
REVOKE ALL ON ALL TABLES IN SCHEMA ar_map FROM PUBLIC,ar_map_api,ar_map_identity;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA ar_map FROM PUBLIC,ar_map_api,ar_map_identity;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ar_map FROM PUBLIC,ar_map_api,ar_map_identity;
ALTER DEFAULT PRIVILEGES FOR ROLE ar_map_owner IN SCHEMA ar_map REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
-- Global default EXECUTE must be removed too: schema-local revocation cannot override it.
ALTER DEFAULT PRIVILEGES FOR ROLE ar_map_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
GRANT USAGE ON SCHEMA ar_map TO ar_map_api,ar_map_identity;
-- Fixed trusted search path including pg_temp last; no dynamic SQL in entry points.
ALTER FUNCTION ar_map.ingest_candidate(text,text,text,text,text,bigint,text,text,text,bytea) SECURITY DEFINER;
ALTER FUNCTION ar_map.ingest_candidate(text,text,text,text,text,bigint,text,text,text,bytea) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.read_published_map(text,text,text) SECURITY DEFINER;
ALTER FUNCTION ar_map.read_published_map(text,text,text) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.manage_review(text,text,text,text,boolean) SECURITY DEFINER;
ALTER FUNCTION ar_map.manage_review(text,text,text,text,boolean) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.manage_publish(text,text,text,text,text,bigint,text) SECURITY DEFINER;
ALTER FUNCTION ar_map.manage_publish(text,text,text,text,text,bigint,text) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.manage_rollback(text,text,text,text,bigint,text) SECURITY DEFINER;
ALTER FUNCTION ar_map.manage_rollback(text,text,text,text,bigint,text) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.create_anchor(text,text,text,text,text,bigint,double precision[],double precision[],text,text) SECURITY DEFINER;
ALTER FUNCTION ar_map.create_anchor(text,text,text,text,text,bigint,double precision[],double precision[],text,text) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.resolve_anchor(text,text,text,text) SECURITY DEFINER;
ALTER FUNCTION ar_map.resolve_anchor(text,text,text,text) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.revoke_session(text) SECURITY DEFINER;
ALTER FUNCTION ar_map.revoke_session(text) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.issue_session(text,text,text,text,integer) SECURITY DEFINER;
ALTER FUNCTION ar_map.issue_session(text,text,text,text,integer) SET search_path=pg_catalog,ar_map,pg_temp;
-- Nested helpers also need explicit pg_temp last (otherwise implicitly first).
ALTER FUNCTION ar_map.require_role(text,text,text[]) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.review_candidate(text,text,text,text,boolean) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.publish_candidate(text,text,text,text,text,bigint,text) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.rollback_map(text,text,text,text,bigint,text) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.management_actor(text,text,text[]) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.anchor_session(text,text,boolean) SET search_path=pg_catalog,ar_map,pg_temp;
ALTER FUNCTION ar_map.invalidate_actor_sessions() SET search_path=pg_catalog,ar_map,pg_temp;
GRANT EXECUTE ON FUNCTION
 ar_map.ingest_candidate(text,text,text,text,text,bigint,text,text,text,bytea),
 ar_map.read_published_map(text,text,text),
 ar_map.manage_review(text,text,text,text,boolean),
 ar_map.manage_publish(text,text,text,text,text,bigint,text),
 ar_map.manage_rollback(text,text,text,text,bigint,text),
 ar_map.create_anchor(text,text,text,text,text,bigint,double precision[],double precision[],text,text),
 ar_map.resolve_anchor(text,text,text,text),
 ar_map.revoke_session(text)
 TO ar_map_api;
GRANT EXECUTE ON FUNCTION ar_map.issue_session(text,text,text,text,integer) TO ar_map_identity;
COMMIT;
