BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Only pending Studio submissions, never an arbitrary candidate or a self-review.
CREATE FUNCTION studio_review_payload(p_digest text,p_space text,p_map text,p_candidate text)
RETURNS TABLE(body bytea,digest text,bytes integer,manifest jsonb,manifest_digest text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 PERFORM management_actor(p_digest,p_space,ARRAY['reviewer','owner']);
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest;
 PERFORM 1 FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF NOT FOUND OR s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT p.body,c.digest,c.bytes,r.manifest,r.manifest_digest
 FROM studio_receipts r
 JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
 JOIN candidate_payloads p ON (p.space_id,p.map_id,p.candidate_id)=(c.space_id,c.map_id,c.id)
 WHERE r.project_id=s.project_id AND r.space_id=p_space AND r.map_id=p_map AND r.candidate_id=p_candidate
 AND r.actor_id<>s.actor_id AND c.submitter<>s.actor_id AND c.state='quarantined'
 AND r.map_digest=c.digest AND c.bytes=octet_length(p.body) AND c.digest=encode(sha256(p.body),'hex')
 FOR SHARE OF c,p;
END $$;
REVOKE ALL ON FUNCTION studio_review_payload(text,text,text,text) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
COMMIT;
