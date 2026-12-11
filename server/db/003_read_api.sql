BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
-- Trusted backend only. Child sessions cannot receive private spatial descriptors.
CREATE FUNCTION read_published_map(p_token_digest text,p_space text,p_map text)
RETURNS TABLE(revision_id text,generation bigint,digest text,body bytea)
LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE;
BEGIN
 SELECT * INTO s FROM sessions WHERE token_digest=p_token_digest AND revoked_at IS NULL
 AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR s.child_mode THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM projects WHERE id=s.project_id AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM project_spaces WHERE project_id=s.project_id AND space_id=p_space FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM require_role(p_space,s.actor_id,ARRAY['reader','contributor','reviewer','owner']);
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF h.head_revision IS NULL THEN RETURN; END IF;
 RETURN QUERY SELECT r.id,h.generation,c.digest,p.body FROM revisions r
 JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
 JOIN candidate_payloads p ON (p.space_id,p.map_id,p.candidate_id)=(c.space_id,c.map_id,c.id)
 WHERE r.space_id=p_space AND r.map_id=p_map AND r.id=h.head_revision
 AND c.state='published';
END $$;
REVOKE ALL ON FUNCTION read_published_map(text,text,text) FROM PUBLIC;
COMMIT;
