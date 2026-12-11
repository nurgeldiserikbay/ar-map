BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
-- Provisioned by trusted identity/consent administration, never by a public client.
CREATE TABLE project_actors (
 project_id text NOT NULL REFERENCES projects(id),
 actor_id text NOT NULL,
 child_mode boolean NOT NULL DEFAULT true,
 adult_write_consent boolean NOT NULL DEFAULT false,
 revoked_at timestamptz,
 PRIMARY KEY(project_id,actor_id),
 CHECK(NOT child_mode OR NOT adult_write_consent)
);
-- Existing sessions are revoked on migration because their policy provenance
-- predates the authority table. Reissue only after identity provisioning.
UPDATE sessions SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
CREATE FUNCTION issue_session(p_project text,p_actor text,p_id text,p_digest text,p_ttl integer)
RETURNS timestamptz LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE a project_actors%ROWTYPE; expiry timestamptz;
BEGIN
 IF p_ttl IS NULL OR p_ttl NOT BETWEEN 60 AND 3600 THEN RAISE EXCEPTION 'invalid ttl' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM projects WHERE id=p_project AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM project_actors WHERE project_id=p_project AND actor_id=p_actor AND revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM sessions WHERE project_id=p_project AND actor_id=p_actor AND revoked_at IS NULL AND expires_at>clock_timestamp())>=5 THEN
 RAISE EXCEPTION 'session limit' USING ERRCODE='54000'; END IF;
 expiry:=clock_timestamp()+make_interval(secs=>p_ttl);
 INSERT INTO sessions(id,project_id,actor_id,token_digest,expires_at,adult_write_consent,child_mode)
 VALUES(p_id,p_project,p_actor,p_digest,expiry,a.adult_write_consent,a.child_mode);
 RETURN expiry;
END $$;
-- Self revocation requires only possession of the session token; repeat safe.
CREATE FUNCTION revoke_session(p_digest text)
RETURNS void LANGUAGE sql SET search_path=ar_map,pg_catalog AS $$
 UPDATE sessions SET revoked_at=clock_timestamp() WHERE token_digest=p_digest AND revoked_at IS NULL
$$;
-- Any authoritative policy change invalidates all earlier session snapshots.
CREATE FUNCTION invalidate_actor_sessions()
RETURNS trigger LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN
 UPDATE sessions SET revoked_at=clock_timestamp() WHERE project_id=OLD.project_id AND actor_id=OLD.actor_id AND revoked_at IS NULL;
 RETURN OLD;
 END IF;
 IF NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.actor_id IS DISTINCT FROM OLD.actor_id THEN
 RAISE EXCEPTION 'actor identity immutable' USING ERRCODE='22023'; END IF;
 IF NEW.child_mode IS DISTINCT FROM OLD.child_mode OR NEW.adult_write_consent IS DISTINCT FROM OLD.adult_write_consent OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
 UPDATE sessions SET revoked_at=clock_timestamp() WHERE project_id=OLD.project_id AND actor_id=OLD.actor_id AND revoked_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER actor_policy_invalidate AFTER UPDATE OR DELETE ON project_actors FOR EACH ROW EXECUTE FUNCTION invalidate_actor_sessions();
CREATE INDEX session_actor_active ON sessions(project_id,actor_id,expires_at) WHERE revoked_at IS NULL;
REVOKE ALL ON ALL TABLES IN SCHEMA ar_map FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ar_map FROM PUBLIC;
COMMIT;
