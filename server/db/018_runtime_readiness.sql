BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Only a schema compatibility signal; no user data or privileged table access.
CREATE FUNCTION runtime_schema_version() RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,ar_map,pg_temp AS $$ SELECT 18 $$;
REVOKE ALL ON FUNCTION runtime_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION runtime_schema_version() TO ar_map_api,ar_map_exchange;
COMMIT;
