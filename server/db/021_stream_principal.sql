-- Audit follow-up (docs/security/server-release-audit.md):
-- P1-6: an opaque principal key per session so the stream handler can limit
--       concurrent SSE streams per actor, not only per token (an actor may hold
--       up to five sessions).
-- P2-2: consumed_assertions is purged of rows that can no longer be replayed.
-- Runs as ar_map_owner after 020.
BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;

-- Opaque, stable key of (project, actor) for an active session of an active
-- project. No identifiers leave the database; the key is only compared in
-- process memory. Unknown, expired or revoked sessions are denied (42501).
CREATE FUNCTION stream_principal(p_digest text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest AND revoked_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM projects WHERE id=s.project_id AND revoked_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 RETURN encode(sha256(convert_to(s.project_id||chr(31)||s.actor_id,'UTF8')),'hex');
END $$;
REVOKE ALL ON FUNCTION stream_principal(text) FROM PUBLIC,ar_map_identity,ar_map_exchange,ar_map_control;
GRANT EXECUTE ON FUNCTION stream_principal(text) TO ar_map_api;

-- Same contract as 015; adds a bounded purge. A row whose deadline has passed
-- can never be accepted again (deadline<=now is rejected before the insert),
-- so deleting it cannot reopen a replay. Five minutes of margin, at most 100
-- rows per call, so an exchange never does unbounded work.
CREATE OR REPLACE FUNCTION exchange_assertion(p_project text,p_actor text,p_jti text,p_exp bigint,p_id text,p_digest text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE expiry timestamptz; deadline timestamptz;
BEGIN
 IF p_exp IS NULL OR p_exp<0 OR p_exp>253402300799 OR p_jti IS NULL OR p_jti !~ '^[A-Za-z0-9_-]{16,80}$' THEN RAISE EXCEPTION 'invalid assertion' USING ERRCODE='22023'; END IF;
 deadline:=to_timestamp(p_exp);
 IF deadline<=clock_timestamp() OR deadline>clock_timestamp()+interval '60 seconds' THEN RAISE EXCEPTION 'expired assertion' USING ERRCODE='42501'; END IF;
 DELETE FROM consumed_assertions WHERE ctid IN (
  SELECT ctid FROM consumed_assertions WHERE expires_at<clock_timestamp()-interval '5 minutes' ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED);
 INSERT INTO consumed_assertions VALUES(p_project,p_jti,deadline) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RAISE EXCEPTION 'assertion already consumed' USING ERRCODE='23505'; END IF;
 expiry:=issue_session(p_project,p_actor,p_id,p_digest,900);
 IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'expired assertion' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $$;
REVOKE ALL ON FUNCTION exchange_assertion(text,text,text,bigint,text,text) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_control;
GRANT EXECUTE ON FUNCTION exchange_assertion(text,text,text,bigint,text,text) TO ar_map_exchange;

CREATE OR REPLACE FUNCTION runtime_schema_version() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
 SELECT CASE WHEN held THEN 0 ELSE 21 END FROM recovery_state WHERE singleton
$$;
COMMIT;
