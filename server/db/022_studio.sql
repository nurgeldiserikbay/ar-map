BEGIN;
-- Studio additive candidate; no runtime grants, no readiness bump.

-- Source: 022_studio_foundation.sql
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Experimental foundation. Not in the production migration directory.
CREATE TABLE studio_tasks (
 project_id text NOT NULL,
 task_id text NOT NULL CHECK(task_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 space_id text NOT NULL,
 map_id text NOT NULL,
 frame_id text NOT NULL CHECK(frame_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 base_revision text CHECK(base_revision ~ '^[A-Za-z0-9_-]{1,80}$'),
 generation bigint NOT NULL CHECK(generation BETWEEN 0 AND 9007199254740991),
 assignee_id text NOT NULL CHECK(assignee_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 created_by text NOT NULL CHECK(created_by ~ '^[A-Za-z0-9_-]{1,80}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 cancelled_at timestamptz CHECK(cancelled_at>=created_at),
 PRIMARY KEY(project_id,task_id),
 UNIQUE(project_id,task_id,space_id,map_id,assignee_id),
 FOREIGN KEY(project_id,space_id) REFERENCES project_spaces(project_id,space_id) ON DELETE CASCADE,
 FOREIGN KEY(space_id,map_id) REFERENCES maps(space_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_tasks_space_map ON studio_tasks(space_id,map_id);
CREATE INDEX studio_tasks_project_space ON studio_tasks(project_id,space_id);
CREATE TABLE studio_receipts (
 project_id text NOT NULL,
 task_id text NOT NULL,
 space_id text NOT NULL,
 map_id text NOT NULL,
 actor_id text NOT NULL,
 candidate_id text NOT NULL,
 capture_id text NOT NULL CHECK(capture_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 map_digest text NOT NULL CHECK(map_digest ~ '^[0-9a-f]{64}$'),
 manifest_digest text NOT NULL CHECK(manifest_digest ~ '^[0-9a-f]{64}$'),
 manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object' AND octet_length(manifest::text)<=8192),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(project_id,task_id),
 UNIQUE(space_id,map_id,candidate_id),
 FOREIGN KEY(project_id,task_id,space_id,map_id,actor_id)
 REFERENCES studio_tasks(project_id,task_id,space_id,map_id,assignee_id) ON DELETE CASCADE,
 FOREIGN KEY(space_id,map_id,candidate_id) REFERENCES candidates(space_id,map_id,id) ON DELETE CASCADE
);
REVOKE ALL ON studio_tasks,studio_receipts FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
-- No callable routines or grants yet. Task state, quota and receipt provenance
-- must be checked by atomic trusted SQL before enabling any runtime writes.

-- Source: studio_task_operations.sql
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

-- Source: studio_task_read.sql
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

-- Source: studio_review_payload.sql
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

-- Source: studio_workers.sql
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
