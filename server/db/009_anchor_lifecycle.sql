BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Original anchor remains immutable, preserving create idempotency.
-- Every edit is append-only, with a monotonically increasing per-anchor version.
CREATE TABLE anchor_edits (
 space_id text NOT NULL,map_id text NOT NULL,project_id text NOT NULL,anchor_id text NOT NULL,
 version bigint NOT NULL CHECK(version>1), map_revision text NOT NULL, actor_id text NOT NULL,
 deleted boolean NOT NULL, pose_t double precision[],pose_q double precision[],
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(space_id,map_id,project_id,anchor_id,version),
 FOREIGN KEY(space_id,map_id,project_id,anchor_id) REFERENCES anchors(space_id,map_id,project_id,id),
 FOREIGN KEY(space_id,map_id,map_revision) REFERENCES revisions(space_id,map_id,id),
 CHECK((deleted AND pose_t IS NULL AND pose_q IS NULL) OR
 (NOT deleted AND pose_t IS NOT NULL AND pose_q IS NOT NULL
 AND array_ndims(pose_t)=1 AND cardinality(pose_t)=3 AND array_lower(pose_t,1)=1 AND array_position(pose_t,NULL) IS NULL
 AND pose_t[1] BETWEEN -1000 AND 1000 AND pose_t[2] BETWEEN -1000 AND 1000 AND pose_t[3] BETWEEN -1000 AND 1000
 AND array_ndims(pose_q)=1 AND cardinality(pose_q)=4 AND array_lower(pose_q,1)=1 AND array_position(pose_q,NULL) IS NULL
 AND pose_q[1] BETWEEN -1 AND 1 AND pose_q[2] BETWEEN -1 AND 1 AND pose_q[3] BETWEEN -1 AND 1 AND pose_q[4] BETWEEN -1 AND 1
 AND abs(sqrt(pose_q[1]^2+pose_q[2]^2+pose_q[3]^2+pose_q[4]^2)-1)<=0.000001))
);
CREATE INDEX anchor_page_idx ON anchors(space_id,map_id,project_id,id COLLATE "C");
CREATE FUNCTION anchor_lineage(p_space text,p_map text,p_head text)
RETURNS TABLE(revision_id text) LANGUAGE sql STABLE SET search_path=pg_catalog,ar_map,pg_temp AS $$
 WITH RECURSIVE lineage(id,parent_revision) AS (
 SELECT r.id,r.parent_revision FROM revisions r WHERE r.space_id=p_space AND r.map_id=p_map AND r.id=p_head
 UNION ALL SELECT r.id,r.parent_revision FROM revisions r JOIN lineage l ON r.id=l.parent_revision WHERE r.space_id=p_space AND r.map_id=p_map
 ) SELECT id FROM lineage
$$;
CREATE FUNCTION read_anchors(p_digest text,p_space text,p_map text,p_id text,p_after text,p_limit integer)
RETURNS TABLE(anchor_id text,frame_id text,created_revision text,head_revision text,generation bigint,pose_t double precision[],pose_q double precision[],anchor_version bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE;
BEGIN
 s:=anchor_session(p_digest,p_space,false);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 THEN RAISE EXCEPTION 'invalid limit' USING ERRCODE='22023'; END IF;
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF h.head_revision IS NULL THEN RETURN; END IF;
 RETURN QUERY WITH lineage AS MATERIALIZED (SELECT revision_id FROM anchor_lineage(p_space,p_map,h.head_revision))
 SELECT a.id,a.frame_id,a.created_revision,h.head_revision,h.generation,
 coalesce(e.pose_t,a.pose_t),coalesce(e.pose_q,a.pose_q),coalesce(e.version,1::bigint)
 FROM anchors a
 LEFT JOIN LATERAL (SELECT x.* FROM anchor_edits x WHERE (x.space_id,x.map_id,x.project_id,x.anchor_id)=(a.space_id,a.map_id,a.project_id,a.id) ORDER BY x.version DESC LIMIT 1) e ON true
 WHERE a.space_id=p_space AND a.map_id=p_map AND a.project_id=s.project_id AND a.frame_id=h.frame_id
 AND (p_id IS NULL OR a.id=p_id) AND (p_after IS NULL OR a.id COLLATE "C">p_after COLLATE "C")
 AND NOT coalesce(e.deleted,false)
 AND a.created_revision IN (SELECT revision_id FROM lineage)
 AND coalesce(e.map_revision,a.created_revision) IN (SELECT revision_id FROM lineage)
 ORDER BY a.id COLLATE "C" LIMIT p_limit;
END $$;
-- Keep old API entry point semantically compatible; it must not leak deleted/edited anchors.
CREATE OR REPLACE FUNCTION resolve_anchor(p_digest text,p_space text,p_map text,p_id text)
RETURNS TABLE(anchor_id text,frame_id text,created_revision text,head_revision text,generation bigint,pose_t double precision[],pose_q double precision[])
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
 SELECT r.anchor_id,r.frame_id,r.created_revision,r.head_revision,r.generation,r.pose_t,r.pose_q
 FROM read_anchors(p_digest,p_space,p_map,p_id,NULL,1) r WHERE p_id IS NOT NULL
$$;
CREATE FUNCTION mutate_anchor(p_digest text,p_space text,p_map text,p_id text,p_revision text,p_generation bigint,p_version bigint,p_delete boolean,p_t double precision[],p_q double precision[])
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE; a anchors%ROWTYPE; e anchor_edits%ROWTYPE; v bigint;
BEGIN
 s:=anchor_session(p_digest,p_space,true);
 IF p_delete IS NULL OR p_version IS NULL OR p_version<1 THEN RAISE EXCEPTION 'invalid mutation' USING ERRCODE='22023'; END IF;
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF h.head_revision IS NULL OR h.head_revision IS DISTINCT FROM p_revision OR h.generation IS DISTINCT FROM p_generation THEN RAISE EXCEPTION 'stale map' USING ERRCODE='40001'; END IF;
 SELECT * INTO a FROM anchors WHERE space_id=p_space AND map_id=p_map AND project_id=s.project_id AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'anchor unavailable' USING ERRCODE='P0002'; END IF;
 IF a.creator<>s.actor_id AND NOT EXISTS(SELECT 1 FROM space_members WHERE space_id=p_space AND actor_id=s.actor_id AND role='owner') THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO e FROM anchor_edits WHERE space_id=p_space AND map_id=p_map AND project_id=s.project_id AND anchor_id=p_id ORDER BY version DESC LIMIT 1;
 v:=coalesce(e.version,1);
 IF coalesce(e.deleted,false) THEN
  IF p_delete AND p_version=v-1 THEN RETURN v; END IF;
  RAISE EXCEPTION 'anchor unavailable' USING ERRCODE='P0002';
 END IF;
 IF p_version<>v THEN RAISE EXCEPTION 'stale anchor' USING ERRCODE='40001'; END IF;
 IF NOT p_delete AND (a.frame_id<>h.frame_id OR NOT EXISTS(SELECT 1 FROM anchor_lineage(p_space,p_map,h.head_revision) WHERE revision_id=coalesce(e.map_revision,a.created_revision))) THEN RAISE EXCEPTION 'incompatible anchor' USING ERRCODE='40001'; END IF;
 INSERT INTO anchor_edits(space_id,map_id,project_id,anchor_id,version,map_revision,actor_id,deleted,pose_t,pose_q)
 VALUES(p_space,p_map,s.project_id,p_id,v+1,h.head_revision,s.actor_id,p_delete,p_t,p_q);
 RETURN v+1;
END $$;
REVOKE ALL ON TABLE anchor_edits FROM PUBLIC;
REVOKE ALL ON FUNCTION anchor_lineage(text,text,text),read_anchors(text,text,text,text,text,integer),mutate_anchor(text,text,text,text,text,bigint,bigint,boolean,double precision[],double precision[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION read_anchors(text,text,text,text,text,integer),mutate_anchor(text,text,text,text,text,bigint,bigint,boolean,double precision[],double precision[]) TO ar_map_api;
COMMIT;
