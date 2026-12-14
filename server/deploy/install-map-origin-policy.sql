BEGIN;
-- Optional strict policy; no change to core migration version.
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ar_map_attestation') THEN
  CREATE ROLE ar_map_attestation NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ar_map_attestation' AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
 THEN RAISE EXCEPTION 'unsafe attestation role';END IF;
END $$;
GRANT USAGE ON SCHEMA ar_map TO ar_map_attestation;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=pg_catalog,ar_map,pg_temp;
CREATE TABLE IF NOT EXISTS map_origin_required (
 project_id text PRIMARY KEY REFERENCES projects(id),
 enabled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS map_origin_receipts (
 space_id text NOT NULL,map_id text NOT NULL,candidate_id text NOT NULL,
 project_id text NOT NULL REFERENCES projects(id),
 receipt_id text NOT NULL CHECK(receipt_id ~ '^[A-Za-z0-9_-]{16,80}$'),
 receipt_digest text NOT NULL CHECK(receipt_digest ~ '^[0-9a-f]{64}$'),
 body_digest text NOT NULL CHECK(body_digest ~ '^[0-9a-f]{64}$'),
 verifier text NOT NULL CHECK(verifier ~ '^[A-Za-z0-9_-]{1,80}$'),
 key_id text NOT NULL CHECK(key_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(space_id,map_id,candidate_id),
 UNIQUE(project_id,receipt_id),
 FOREIGN KEY(space_id,map_id,candidate_id) REFERENCES candidates(space_id,map_id,id) ON DELETE CASCADE
);
-- Fresh projects only: never silently bless historical/unverified revisions.
CREATE OR REPLACE FUNCTION control_require_map_origin(p_project text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 PERFORM 1 FROM projects WHERE id=p_project AND revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'project unavailable' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM map_origin_required WHERE project_id=p_project) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM project_spaces ps JOIN revisions r ON r.space_id=ps.space_id WHERE ps.project_id=p_project)
 THEN RAISE EXCEPTION 'existing revisions require separate migration review' USING ERRCODE='22023';END IF;
 INSERT INTO map_origin_required(project_id) VALUES(p_project);
 RETURN true;
END $$;
-- Trusted verifier adapter only. SQL cannot verify a hardware attestation.
CREATE OR REPLACE FUNCTION record_map_origin(p_project text,p_actor text,p_space text,p_map text,p_candidate text,p_frame text,p_generation bigint,p_body_digest text,p_issuer text,p_kid text,p_receipt_id text,p_receipt_digest text,p_expires bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE c candidates%ROWTYPE; prior map_origin_receipts%ROWTYPE; deadline timestamptz;
BEGIN
 IF p_expires IS NULL OR p_expires<0 OR p_expires>253402300799 OR p_generation IS NULL OR p_generation<0
 OR p_receipt_id IS NULL OR p_receipt_id !~ '^[A-Za-z0-9_-]{16,80}$'
 OR p_receipt_digest IS NULL OR p_receipt_digest !~ '^[0-9a-f]{64}$'
 OR p_body_digest IS NULL OR p_body_digest !~ '^[0-9a-f]{64}$'
 OR p_issuer IS NULL OR p_issuer !~ '^[A-Za-z0-9_-]{1,80}$'
 OR p_kid IS NULL OR p_kid !~ '^[A-Za-z0-9_-]{1,80}$'
 THEN RAISE EXCEPTION 'invalid evidence' USING ERRCODE='22023';END IF;
 deadline:=to_timestamp(p_expires);
 IF deadline<=clock_timestamp() OR deadline>clock_timestamp()+interval '120 seconds' THEN RAISE EXCEPTION 'expired evidence' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM projects WHERE id=p_project AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM project_actors WHERE project_id=p_project AND actor_id=p_actor AND revoked_at IS NULL AND NOT child_mode AND adult_write_consent FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM project_spaces WHERE project_id=p_project AND space_id=p_space FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501';END IF;
 PERFORM require_role(p_space,p_actor,ARRAY['contributor','reviewer','owner']);
 PERFORM 1 FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM candidates WHERE space_id=p_space AND map_id=p_map AND id=p_candidate FOR UPDATE;
 IF NOT FOUND OR c.submitter IS DISTINCT FROM p_actor OR c.frame_id IS DISTINCT FROM p_frame OR c.base_generation IS DISTINCT FROM p_generation OR c.digest IS DISTINCT FROM p_body_digest
 OR c.producer<>'device' OR c.state NOT IN ('quarantined','accepted')
 OR EXISTS(SELECT 1 FROM merge_provenance WHERE space_id=p_space AND target_map=p_map AND candidate_id=p_candidate)
 THEN RAISE EXCEPTION 'candidate mismatch' USING ERRCODE='42501';END IF;
 IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'expired evidence' USING ERRCODE='42501';END IF;
 SELECT * INTO prior FROM map_origin_receipts WHERE space_id=p_space AND map_id=p_map AND candidate_id=p_candidate;
 IF FOUND THEN
  IF prior.project_id=p_project AND prior.receipt_id=p_receipt_id AND prior.receipt_digest=p_receipt_digest AND prior.body_digest=p_body_digest AND prior.verifier=p_issuer AND prior.key_id=p_kid THEN RETURN false;END IF;
  RAISE EXCEPTION 'receipt conflict' USING ERRCODE='23505';
 END IF;
 INSERT INTO map_origin_receipts(space_id,map_id,candidate_id,project_id,receipt_id,receipt_digest,body_digest,verifier,key_id)
 VALUES(p_space,p_map,p_candidate,p_project,p_receipt_id,p_receipt_digest,p_body_digest,p_issuer,p_kid);
 RETURN true;
END $$;
-- Protect publication AND rollback, including legacy direct SQL entry points.
CREATE OR REPLACE FUNCTION require_verified_map_head() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF NEW.head_revision IS NULL OR NEW.head_revision IS NOT DISTINCT FROM OLD.head_revision THEN RETURN NEW;END IF;
 IF EXISTS(SELECT 1 FROM project_spaces ps JOIN map_origin_required q ON q.project_id=ps.project_id WHERE ps.space_id=NEW.space_id)
 AND NOT EXISTS(
  SELECT 1 FROM revisions r JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
  JOIN map_origin_receipts e ON (e.space_id,e.map_id,e.candidate_id)=(c.space_id,c.map_id,c.id)
  JOIN project_spaces ps ON ps.space_id=c.space_id AND ps.project_id=e.project_id
  WHERE (r.space_id,r.map_id,r.id)=(NEW.space_id,NEW.id,NEW.head_revision) AND c.producer='device' AND c.state='published' AND c.digest=e.body_digest
  AND NOT EXISTS(SELECT 1 FROM merge_provenance m WHERE (m.space_id,m.target_map,m.candidate_id)=(c.space_id,c.map_id,c.id))
 ) THEN RAISE EXCEPTION 'verified map origin required' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS map_origin_head_guard ON maps;
CREATE TRIGGER map_origin_head_guard BEFORE UPDATE OF head_revision ON maps FOR EACH ROW EXECUTE FUNCTION require_verified_map_head();
REVOKE ALL ON TABLE map_origin_required,map_origin_receipts FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control,ar_map_attestation;
REVOKE ALL ON FUNCTION control_require_map_origin(text),record_map_origin(text,text,text,text,text,text,bigint,text,text,text,text,text,bigint),require_verified_map_head() FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control,ar_map_attestation;
GRANT EXECUTE ON FUNCTION control_require_map_origin(text) TO ar_map_control;
GRANT EXECUTE ON FUNCTION record_map_origin(text,text,text,text,text,text,bigint,text,text,text,text,text,bigint) TO ar_map_attestation;
COMMIT;
