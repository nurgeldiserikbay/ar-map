BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Experimental scoped read model. No runtime grants until migration acceptance.
-- Per-space task quota (256) bounds response size; no raw manifest; assignee IDs only for owner mode.
CREATE FUNCTION studio_list_tasks(p_digest text,p_space text,p_map text,p_mode text)
RETURNS TABLE(task_id text,frame_id text,base_revision text,generation bigint,status text,candidate_id text,assignee_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('mine','review','owner') THEN RAISE EXCEPTION 'invalid task mode' USING ERRCODE='22023'; END IF;
 PERFORM management_actor(p_digest,p_space,CASE WHEN p_mode='owner' THEN ARRAY['owner'] WHEN p_mode='review' THEN ARRAY['reviewer','owner'] ELSE ARRAY['contributor','reviewer','owner'] END);
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest;
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF NOT FOUND OR s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT t.task_id,t.frame_id,t.base_revision,t.generation,
 CASE WHEN r.candidate_id IS NOT NULL THEN c.state::text
 WHEN t.cancelled_at IS NOT NULL THEN 'cancelled'
 WHEN t.frame_id<>h.frame_id OR t.base_revision IS DISTINCT FROM h.head_revision OR t.generation<>h.generation THEN 'stale'
 ELSE 'assigned' END,
 r.candidate_id,CASE WHEN p_mode='owner' THEN t.assignee_id ELSE NULL END
 FROM studio_tasks t
 LEFT JOIN studio_receipts r ON (r.project_id,r.task_id)=(t.project_id,t.task_id)
 LEFT JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
 WHERE t.project_id=s.project_id AND t.space_id=p_space AND t.map_id=p_map
 AND (p_mode='owner' OR (p_mode='mine' AND t.assignee_id=s.actor_id) OR
      (p_mode='review' AND t.assignee_id<>s.actor_id AND c.state='quarantined'))
 ORDER BY t.task_id LIMIT 256;
END $$;
REVOKE ALL ON FUNCTION studio_list_tasks(text,text,text,text) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
COMMIT;
