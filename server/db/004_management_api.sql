BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
-- Internal authorization helper. Locks policy rows for the transaction.
CREATE FUNCTION management_actor(p_digest text,p_space text,p_roles text[])
RETURNS text LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR s.child_mode OR NOT s.adult_write_consent THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM projects WHERE id=s.project_id AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM project_spaces WHERE project_id=s.project_id AND space_id=p_space FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM require_role(p_space,s.actor_id,p_roles);
 RETURN s.actor_id;
END $$;
CREATE FUNCTION manage_review(p_digest text,p_space text,p_map text,p_candidate text,p_accept boolean)
RETURNS void LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE actor text;
BEGIN
 actor:=management_actor(p_digest,p_space,ARRAY['reviewer','owner']);
 PERFORM 1 FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
 actor:=management_actor(p_digest,p_space,ARRAY['reviewer','owner']);
 PERFORM review_candidate(p_space,p_map,p_candidate,actor,p_accept);
END $$;
CREATE FUNCTION manage_publish(p_digest text,p_space text,p_map text,p_candidate text,p_expected_revision text,p_expected_generation bigint,p_revision text)
RETURNS bigint LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE actor text;
BEGIN
 actor:=management_actor(p_digest,p_space,ARRAY['reviewer','owner']);
 PERFORM 1 FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
 actor:=management_actor(p_digest,p_space,ARRAY['reviewer','owner']);
 -- Verify actual stored bytes before exposing a revision.
 PERFORM 1 FROM candidates c JOIN candidate_payloads p ON (p.space_id,p.map_id,p.candidate_id)=(c.space_id,c.map_id,c.id)
 WHERE c.space_id=p_space AND c.map_id=p_map AND c.id=p_candidate AND c.digest=encode(sha256(p.body),'hex') AND c.bytes=octet_length(p.body)
 FOR SHARE OF p;
 IF NOT FOUND THEN RAISE EXCEPTION 'payload unavailable' USING ERRCODE='22023'; END IF;
 RETURN publish_candidate(p_space,p_map,p_candidate,actor,p_expected_revision,p_expected_generation,p_revision);
END $$;
CREATE FUNCTION manage_rollback(p_digest text,p_space text,p_map text,p_expected_revision text,p_expected_generation bigint,p_target text)
RETURNS bigint LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE actor text;
BEGIN
 actor:=management_actor(p_digest,p_space,ARRAY['owner']);
 PERFORM 1 FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
 actor:=management_actor(p_digest,p_space,ARRAY['owner']);
 PERFORM 1 FROM revisions r JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
 JOIN candidate_payloads p ON (p.space_id,p.map_id,p.candidate_id)=(c.space_id,c.map_id,c.id)
 WHERE r.space_id=p_space AND r.map_id=p_map AND r.id=p_target AND c.state='published' AND c.digest=encode(sha256(p.body),'hex') AND c.bytes=octet_length(p.body)
 FOR SHARE OF p;
 IF NOT FOUND THEN RAISE EXCEPTION 'payload unavailable' USING ERRCODE='22023'; END IF;
 RETURN rollback_map(p_space,p_map,actor,p_expected_revision,p_expected_generation,p_target);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ar_map FROM PUBLIC;
COMMIT;
