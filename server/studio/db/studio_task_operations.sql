BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Experimental routines: only owner/test harness until trusted adapter is ready.
CREATE FUNCTION studio_assign(p_digest text,p_space text,p_map text,p_task text,p_worker text,p_frame text,p_base text,p_generation bigint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE;
BEGIN
 s:=lock_owned_space(p_digest,p_space);
 IF p_task IS NULL OR p_task !~ '^[A-Za-z0-9_-]{1,80}$' OR p_worker IS NULL OR p_worker !~ '^[A-Za-z0-9_-]{1,80}$' OR p_generation IS NULL OR p_generation NOT BETWEEN 0 AND 9007199254740991 THEN RAISE EXCEPTION 'invalid task' USING ERRCODE='22023'; END IF;
 -- Space lock serializes membership and lifetime assignment budget.
 PERFORM 1 FROM space_members m JOIN project_actors a ON a.actor_id=m.actor_id AND a.project_id=s.project_id
 WHERE m.space_id=p_space AND m.actor_id=p_worker AND m.role IN ('contributor','reviewer','owner') AND a.revoked_at IS NULL AND NOT a.child_mode AND a.adult_write_consent;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid assignee' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND OR h.frame_id IS DISTINCT FROM p_frame OR h.head_revision IS DISTINCT FROM p_base OR h.generation IS DISTINCT FROM p_generation THEN RAISE EXCEPTION 'stale map' USING ERRCODE='40001'; END IF;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM studio_tasks WHERE project_id=s.project_id AND space_id=p_space)>=256 THEN RAISE EXCEPTION 'studio task limit' USING ERRCODE='P0429'; END IF;
 INSERT INTO studio_tasks(project_id,task_id,space_id,map_id,frame_id,base_revision,generation,assignee_id,created_by)
 VALUES(s.project_id,p_task,p_space,p_map,p_frame,p_base,p_generation,p_worker,s.actor_id);
 RETURN p_task;
END $$;
CREATE FUNCTION studio_cancel(p_digest text,p_space text,p_map text,p_task text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; t studio_tasks%ROWTYPE;
BEGIN
 s:=lock_owned_space(p_digest,p_space);
 PERFORM 1 FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM studio_tasks WHERE project_id=s.project_id AND task_id=p_task AND space_id=p_space AND map_id=p_map FOR UPDATE;
 IF NOT FOUND OR s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM studio_receipts r WHERE (r.project_id,r.task_id)=(t.project_id,t.task_id)) THEN RAISE EXCEPTION 'submitted task' USING ERRCODE='40001'; END IF;
 IF t.cancelled_at IS NOT NULL THEN RETURN false; END IF;
 UPDATE studio_tasks SET cancelled_at=clock_timestamp() WHERE (project_id,task_id)=(t.project_id,t.task_id);
 RETURN true;
END $$;
-- Trusted adapter MUST strictly validate map bytes and the complete manifest and compute its canonical digest.
-- No API grants yet. Map-before-task lock order; ingest and receipt are one transaction.
CREATE FUNCTION studio_submit(p_digest text,p_space text,p_map text,p_task text,p_capture text,p_manifest_digest text,p_manifest jsonb,p_id text,p_body bytea)
RETURNS TABLE(candidate_id text,replayed boolean) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; t studio_tasks%ROWTYPE; h maps%ROWTYPE; r studio_receipts%ROWTYPE; receipt record; dig text;
BEGIN
 PERFORM management_actor(p_digest,p_space,ARRAY['contributor','reviewer','owner']);
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest;
 IF p_capture IS NULL OR p_capture !~ '^[A-Za-z0-9_-]{1,80}$' OR p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{1,80}$' OR p_manifest_digest IS NULL OR p_manifest_digest !~ '^[0-9a-f]{64}$' OR p_manifest IS NULL OR jsonb_typeof(p_manifest)<>'object' OR octet_length(p_manifest::text)>8192 OR p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 10485760 THEN RAISE EXCEPTION 'invalid capture' USING ERRCODE='22023'; END IF;
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM studio_tasks WHERE project_id=s.project_id AND task_id=p_task AND space_id=p_space AND map_id=p_map FOR UPDATE;
 IF NOT FOUND OR t.assignee_id<>s.actor_id OR s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 dig:=encode(sha256(p_body),'hex');
 IF p_manifest->>'taskId' IS DISTINCT FROM t.task_id OR p_manifest->>'captureId' IS DISTINCT FROM p_capture OR p_manifest->>'spaceId' IS DISTINCT FROM t.space_id OR p_manifest->>'mapId' IS DISTINCT FROM t.map_id OR p_manifest->>'frameId' IS DISTINCT FROM t.frame_id OR p_manifest->'baseRevision' IS DISTINCT FROM coalesce(to_jsonb(t.base_revision),'null'::jsonb) OR p_manifest->'generation' IS DISTINCT FROM to_jsonb(t.generation) OR p_manifest->>'mapSha256' IS DISTINCT FROM dig THEN RAISE EXCEPTION 'capture scope mismatch' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM studio_receipts sr WHERE (sr.project_id,sr.task_id)=(t.project_id,t.task_id);
 IF FOUND THEN
  IF r.capture_id<>p_capture OR r.map_digest<>dig OR r.manifest_digest<>p_manifest_digest OR r.manifest<>p_manifest THEN RAISE EXCEPTION 'capture retry conflict' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT r.candidate_id,true; RETURN;
 END IF;
 IF t.cancelled_at IS NOT NULL OR h.frame_id<>t.frame_id OR h.head_revision IS DISTINCT FROM t.base_revision OR h.generation<>t.generation THEN RAISE EXCEPTION 'closed or stale task' USING ERRCODE='40001'; END IF;
 -- Server-generated candidate ID is also the private ingest key. Never adopt an ordinary ingest replay.
 SELECT * INTO receipt FROM ingest_candidate(p_digest,p_space,p_map,t.frame_id,t.base_revision,t.generation,'device',p_id,p_id,p_body);
 IF receipt.replayed THEN RAISE EXCEPTION 'ingestion key collision' USING ERRCODE='23505'; END IF;
 INSERT INTO studio_receipts(project_id,task_id,space_id,map_id,actor_id,candidate_id,capture_id,map_digest,manifest_digest,manifest)
 VALUES(t.project_id,t.task_id,t.space_id,t.map_id,s.actor_id,receipt.candidate_id,p_capture,dig,p_manifest_digest,p_manifest);
 RETURN QUERY SELECT receipt.candidate_id,false;
END $$;
REVOKE ALL ON FUNCTION studio_assign(text,text,text,text,text,text,text,bigint),studio_cancel(text,text,text,text),studio_submit(text,text,text,text,text,text,jsonb,text,bytea) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
COMMIT;
