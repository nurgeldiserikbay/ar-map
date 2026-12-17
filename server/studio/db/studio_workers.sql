BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Owner-only eligible assignees; keyset paging is bounded and contains opaque IDs only.
CREATE FUNCTION studio_list_workers(p_digest text,p_space text,p_map text,p_after text,p_limit integer)
RETURNS TABLE(actor_id text,role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 PERFORM management_actor(p_digest,p_space,ARRAY['owner']);
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR (p_after IS NOT NULL AND p_after !~ '^[A-Za-z0-9_-]{1,80}$') THEN RAISE EXCEPTION 'invalid page' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF NOT FOUND OR s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT m.actor_id,m.role FROM space_members m
 JOIN project_actors a ON a.project_id=s.project_id AND a.actor_id=m.actor_id
 WHERE m.space_id=p_space AND m.role IN ('contributor','reviewer','owner')
 AND a.revoked_at IS NULL AND NOT a.child_mode AND a.adult_write_consent
 AND (p_after IS NULL OR m.actor_id COLLATE "C">p_after COLLATE "C")
 ORDER BY m.actor_id COLLATE "C" LIMIT p_limit+1;
END $$;
REVOKE ALL ON FUNCTION studio_list_workers(text,text,text,text,integer) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
COMMIT;
