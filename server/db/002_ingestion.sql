BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
CREATE TABLE projects (
 id text PRIMARY KEY CHECK(id ~ '^[A-Za-z0-9_-]{1,80}$'),
 revoked_at timestamptz
);
CREATE TABLE project_spaces (
 project_id text REFERENCES projects(id),
 space_id text REFERENCES spaces(id),
 PRIMARY KEY(project_id,space_id)
);
CREATE TABLE sessions (
 id text PRIMARY KEY,
 project_id text NOT NULL REFERENCES projects(id),
 actor_id text NOT NULL,
 token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 adult_write_consent boolean NOT NULL DEFAULT false,
 child_mode boolean NOT NULL DEFAULT true
);
CREATE TABLE candidate_payloads (
 space_id text NOT NULL,map_id text NOT NULL,candidate_id text NOT NULL,
 body bytea NOT NULL CHECK(octet_length(body) BETWEEN 1 AND 10485760),
 PRIMARY KEY(space_id,map_id,candidate_id),
 FOREIGN KEY(space_id,map_id,candidate_id) REFERENCES candidates(space_id,map_id,id)
);
CREATE TABLE ingestion_keys (
 project_id text NOT NULL REFERENCES projects(id),
 actor_id text NOT NULL,space_id text NOT NULL,map_id text NOT NULL,
 idem_key text NOT NULL CHECK(idem_key ~ '^[A-Za-z0-9_-]{1,80}$'),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 base_generation bigint NOT NULL,
 candidate_id text NOT NULL,
 PRIMARY KEY(project_id,actor_id,space_id,map_id,idem_key),
 FOREIGN KEY(space_id,map_id,candidate_id) REFERENCES candidates(space_id,map_id,id)
);
-- Trusted adapter only: it checks strict JSON and validates exact bytes before this call.
-- Token digest is computed by backend from a high-entropy bearer secret.
CREATE FUNCTION ingest_candidate(p_token_digest text,p_space text,p_map text,p_frame text,
 p_base text,p_generation bigint,p_producer text,p_key text,p_id text,p_body bytea)
RETURNS TABLE(candidate_id text,replayed boolean)
LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE; k ingestion_keys%ROWTYPE; dig text;
BEGIN
 SELECT * INTO s FROM sessions WHERE token_digest=p_token_digest AND revoked_at IS NULL
 AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR s.child_mode OR NOT s.adult_write_consent THEN
  RAISE EXCEPTION 'access denied' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM projects WHERE id=s.project_id AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM project_spaces WHERE project_id=s.project_id AND space_id=p_space FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM require_role(p_space,s.actor_id,ARRAY['contributor','reviewer','owner']);
 IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 10485760
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_-]{1,80}$'
 OR p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{1,80}$'
 OR p_generation IS NULL OR p_generation<0 OR p_producer IS NULL OR p_producer NOT IN ('device','synthetic')
 THEN RAISE EXCEPTION 'invalid submission' USING ERRCODE='22023'; END IF;
 dig:=encode(sha256(p_body),'hex');
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
 -- Map lock serializes both retries and concurrent submissions. Recheck expiry after wait.
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO k FROM ingestion_keys WHERE project_id=s.project_id AND actor_id=s.actor_id
 AND space_id=p_space AND map_id=p_map AND idem_key=p_key;
 IF FOUND THEN
  IF k.digest<>dig OR k.base_generation<>p_generation THEN RAISE EXCEPTION 'idempotency conflict' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT k.candidate_id,true; RETURN;
 END IF;
 IF h.head_revision IS DISTINCT FROM p_base OR h.generation<>p_generation OR h.frame_id IS DISTINCT FROM p_frame
 THEN RAISE EXCEPTION 'stale map' USING ERRCODE='40001'; END IF;
 -- Initial bounded storage; external object storage will replace bytea.
 INSERT INTO candidates(space_id,map_id,id,submitter,base_revision,base_generation,frame_id,digest,bytes,object_key,producer)
 VALUES(p_space,p_map,p_id,s.actor_id,p_base,p_generation,p_frame,dig,octet_length(p_body),
 'db/'||p_space||'/'||p_map||'/'||p_id,p_producer);
 INSERT INTO candidate_payloads VALUES(p_space,p_map,p_id,p_body);
 INSERT INTO ingestion_keys VALUES(s.project_id,s.actor_id,p_space,p_map,p_key,dig,p_generation,p_id);
 RETURN QUERY SELECT p_id,false;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA ar_map FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ar_map FROM PUBLIC;
COMMIT;
