BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Owner-only directory; opaque actor IDs, never contact details or policy flags.
-- Staff pagination is bounded; assignments are bounded by the existing per-space quota.
CREATE FUNCTION studio_owner_directory(p_digest text,p_space text,p_map text,p_after text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE; result jsonb;
BEGIN
 IF p_after IS NOT NULL AND p_after !~ '^[A-Za-z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'invalid cursor' USING ERRCODE='22023'; END IF;
 PERFORM management_actor(p_digest,p_space,ARRAY['owner']);
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest;
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF NOT FOUND OR s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 WITH staff AS (
  SELECT m.actor_id,m.role FROM space_members m JOIN project_actors a ON a.actor_id=m.actor_id AND a.project_id=s.project_id
  WHERE m.space_id=p_space AND m.role IN ('contributor','reviewer','owner') AND a.revoked_at IS NULL AND NOT a.child_mode AND a.adult_write_consent
  AND (p_after IS NULL OR m.actor_id COLLATE "C">p_after COLLATE "C")
  ORDER BY m.actor_id COLLATE "C" LIMIT 101
 ), page AS (
  SELECT * FROM staff ORDER BY actor_id COLLATE "C" LIMIT 100
 ), task_rows AS (
  SELECT t.task_id,t.assignee_id,t.frame_id,t.base_revision,t.generation,r.candidate_id,
  CASE WHEN r.candidate_id IS NOT NULL THEN c.state
  WHEN t.cancelled_at IS NOT NULL THEN 'cancelled'
  WHEN t.frame_id<>h.frame_id OR t.base_revision IS DISTINCT FROM h.head_revision OR t.generation<>h.generation THEN 'stale'
  ELSE 'assigned' END AS status
  FROM studio_tasks t
  LEFT JOIN studio_receipts r ON (r.project_id,r.task_id)=(t.project_id,t.task_id)
  LEFT JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
  WHERE t.project_id=s.project_id AND t.space_id=p_space AND t.map_id=p_map
  ORDER BY t.task_id COLLATE "C" LIMIT 256
 )
 SELECT jsonb_build_object('frameId',h.frame_id,'baseRevision',h.head_revision,'generation',h.generation,
 'staff',coalesce((SELECT jsonb_agg(jsonb_build_object('actorId',actor_id,'role',role) ORDER BY actor_id COLLATE "C") FROM page),'[]'::jsonb),
 'next',CASE WHEN (SELECT count(*) FROM staff)>100 THEN (SELECT max(actor_id COLLATE "C") FROM page) ELSE NULL END,
 'tasks',coalesce((SELECT jsonb_agg(jsonb_build_object('taskId',task_id,'assigneeId',assignee_id,'frameId',frame_id,'baseRevision',base_revision,'generation',generation,'candidateId',candidate_id,'status',status) ORDER BY task_id COLLATE "C") FROM task_rows),'[]'::jsonb))
 INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION studio_owner_directory(text,text,text,text) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
COMMIT;
