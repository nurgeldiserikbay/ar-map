BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
-- Immutable anchor positions in a stable map frame, private to the creating project.
CREATE TABLE anchors (
 space_id text NOT NULL,map_id text NOT NULL,project_id text NOT NULL REFERENCES projects(id),
 id text NOT NULL CHECK(id ~ '^[A-Za-z0-9_-]{1,80}$'),
 creator text NOT NULL, frame_id text NOT NULL, created_revision text NOT NULL,
 created_generation bigint NOT NULL CHECK(created_generation>=0),
 pose_t double precision[] NOT NULL,pose_q double precision[] NOT NULL,
 idem_key text NOT NULL CHECK(idem_key ~ '^[A-Za-z0-9_-]{1,80}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(space_id,map_id,project_id,id),
 UNIQUE(space_id,map_id,project_id,creator,idem_key),
 FOREIGN KEY(space_id,map_id,created_revision) REFERENCES revisions(space_id,map_id,id),
 CHECK(array_ndims(pose_t)=1 AND cardinality(pose_t)=3 AND array_lower(pose_t,1)=1 AND array_position(pose_t,NULL) IS NULL
 AND pose_t[1] BETWEEN -1000 AND 1000 AND pose_t[2] BETWEEN -1000 AND 1000 AND pose_t[3] BETWEEN -1000 AND 1000),
 CHECK(array_ndims(pose_q)=1 AND cardinality(pose_q)=4 AND array_lower(pose_q,1)=1 AND array_position(pose_q,NULL) IS NULL
 AND pose_q[1] BETWEEN -1 AND 1 AND pose_q[2] BETWEEN -1 AND 1 AND pose_q[3] BETWEEN -1 AND 1 AND pose_q[4] BETWEEN -1 AND 1
 AND abs(sqrt(pose_q[1]^2+pose_q[2]^2+pose_q[3]^2+pose_q[4]^2)-1)<=0.000001)
);
-- Return project and actor from a verified session, never client supplied.
CREATE FUNCTION anchor_session(p_digest text,p_space text,p_write boolean)
RETURNS sessions LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR s.child_mode OR (p_write AND NOT s.adult_write_consent)
 THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM projects WHERE id=s.project_id AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM project_spaces WHERE project_id=s.project_id AND space_id=p_space FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM require_role(p_space,s.actor_id,CASE WHEN p_write THEN ARRAY['contributor','reviewer','owner'] ELSE ARRAY['reader','contributor','reviewer','owner'] END);
 RETURN s;
END $$;
CREATE FUNCTION create_anchor(p_digest text,p_space text,p_map text,p_frame text,p_revision text,p_generation bigint,p_t double precision[],p_q double precision[],p_key text,p_id text)
RETURNS TABLE(anchor_id text,replayed boolean)
LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE; a anchors%ROWTYPE;
BEGIN
 s:=anchor_session(p_digest,p_space,true);
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM anchors WHERE space_id=p_space AND map_id=p_map AND project_id=s.project_id AND creator=s.actor_id AND idem_key=p_key;
 IF FOUND THEN
  IF a.frame_id IS DISTINCT FROM p_frame OR a.created_revision IS DISTINCT FROM p_revision OR a.created_generation IS DISTINCT FROM p_generation OR a.pose_t IS DISTINCT FROM p_t OR a.pose_q IS DISTINCT FROM p_q
  THEN RAISE EXCEPTION 'idempotency conflict' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT a.id,true;RETURN;
 END IF;
 IF h.head_revision IS NULL OR h.head_revision IS DISTINCT FROM p_revision OR h.generation IS DISTINCT FROM p_generation OR h.frame_id IS DISTINCT FROM p_frame
 THEN RAISE EXCEPTION 'stale map' USING ERRCODE='40001'; END IF;
 INSERT INTO anchors(space_id,map_id,project_id,id,creator,frame_id,created_revision,created_generation,pose_t,pose_q,idem_key)
 VALUES(p_space,p_map,s.project_id,p_id,s.actor_id,p_frame,p_revision,p_generation,p_t,p_q,p_key);
 RETURN QUERY SELECT p_id,false;
END $$;
CREATE FUNCTION resolve_anchor(p_digest text,p_space text,p_map text,p_id text)
RETURNS TABLE(anchor_id text,frame_id text,created_revision text,head_revision text,generation bigint,pose_t double precision[],pose_q double precision[])
LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE;
BEGIN
 s:=anchor_session(p_digest,p_space,false);
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF h.head_revision IS NULL THEN RETURN; END IF;
 -- After rollback, anchors created on a discarded branch are not resolvable.
 RETURN QUERY WITH RECURSIVE lineage(id,parent_revision) AS (
 SELECT r.id,r.parent_revision FROM revisions r WHERE r.space_id=p_space AND r.map_id=p_map AND r.id=h.head_revision
 UNION ALL SELECT r.id,r.parent_revision FROM revisions r JOIN lineage l ON r.id=l.parent_revision WHERE r.space_id=p_space AND r.map_id=p_map
 )
 SELECT a.id,a.frame_id,a.created_revision,h.head_revision,h.generation,a.pose_t,a.pose_q
 FROM anchors a JOIN lineage l ON l.id=a.created_revision
 WHERE a.space_id=p_space AND a.map_id=p_map AND a.project_id=s.project_id AND a.id=p_id AND a.frame_id=h.frame_id;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA ar_map FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ar_map FROM PUBLIC;
COMMIT;
