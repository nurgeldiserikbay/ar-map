BEGIN;
CREATE ROLE ar_map_exchange NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA ar_map TO ar_map_exchange;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
CREATE TABLE consumed_assertions (
 project_id text NOT NULL REFERENCES projects(id),
 assertion_id text NOT NULL CHECK(assertion_id ~ '^[A-Za-z0-9_-]{16,80}$'),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(project_id,assertion_id)
);
CREATE INDEX consumed_assertions_expiry ON consumed_assertions(expires_at);
-- Only the separate signature-verifying service may call this function.
CREATE FUNCTION exchange_assertion(p_project text,p_actor text,p_jti text,p_exp bigint,p_id text,p_digest text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE expiry timestamptz; deadline timestamptz;
BEGIN
 IF p_exp IS NULL OR p_exp<0 OR p_exp>253402300799 OR p_jti IS NULL OR p_jti !~ '^[A-Za-z0-9_-]{16,80}$' THEN RAISE EXCEPTION 'invalid assertion' USING ERRCODE='22023'; END IF;
 deadline:=to_timestamp(p_exp);
 IF deadline<=clock_timestamp() OR deadline>clock_timestamp()+interval '60 seconds' THEN RAISE EXCEPTION 'expired assertion' USING ERRCODE='42501'; END IF;
 INSERT INTO consumed_assertions VALUES(p_project,p_jti,deadline) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RAISE EXCEPTION 'assertion already consumed' USING ERRCODE='23505'; END IF;
 expiry:=issue_session(p_project,p_actor,p_id,p_digest,900);
 IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'expired assertion' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $$;
REVOKE ALL ON TABLE consumed_assertions FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_control,ar_map_exchange;
REVOKE ALL ON FUNCTION exchange_assertion(text,text,text,bigint,text,text) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_control;
GRANT EXECUTE ON FUNCTION exchange_assertion(text,text,text,bigint,text,text) TO ar_map_exchange;
COMMIT;
