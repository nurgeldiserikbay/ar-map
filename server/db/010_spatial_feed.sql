BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- A cursor is local to one project/space/map, never a global sequence.
CREATE TABLE anchor_feed_heads (
 space_id text NOT NULL,map_id text NOT NULL,project_id text NOT NULL REFERENCES projects(id),
 seq bigint NOT NULL DEFAULT 0 CHECK(seq>=0),
 PRIMARY KEY(space_id,map_id,project_id),
 FOREIGN KEY(space_id,map_id) REFERENCES maps(space_id,id)
);
CREATE TABLE anchor_feed_events (
 space_id text NOT NULL,map_id text NOT NULL,project_id text NOT NULL,
 seq bigint NOT NULL CHECK(seq>0),anchor_id text NOT NULL,anchor_version bigint NOT NULL CHECK(anchor_version>=1),
 kind text NOT NULL CHECK(kind IN ('create','update','delete')),
 PRIMARY KEY(space_id,map_id,project_id,seq),
 FOREIGN KEY(space_id,map_id,project_id) REFERENCES anchor_feed_heads(space_id,map_id,project_id),
 FOREIGN KEY(space_id,map_id,project_id,anchor_id) REFERENCES anchors(space_id,map_id,project_id,id)
);
-- Existing anchors are loaded by bootstrap listing, not replayed as fake events.
-- Every supported anchor writer holds the map row FOR UPDATE before inserting.
-- Incrementing the counter in the same transaction prevents gaps on rollback
-- and commit-order inversion. Triggers are internal, not callable by runtime roles.
CREATE FUNCTION append_anchor_feed() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE n bigint; aid text; av bigint; k text;
BEGIN
 IF TG_TABLE_NAME='anchors' THEN aid:=NEW.id;av:=1;k:='create';
 ELSE aid:=NEW.anchor_id;av:=NEW.version;k:=CASE WHEN NEW.deleted THEN 'delete' ELSE 'update' END; END IF;
 INSERT INTO anchor_feed_heads(space_id,map_id,project_id,seq) VALUES(NEW.space_id,NEW.map_id,NEW.project_id,1)
 ON CONFLICT(space_id,map_id,project_id) DO UPDATE SET seq=anchor_feed_heads.seq+1
 RETURNING seq INTO n;
 INSERT INTO anchor_feed_events VALUES(NEW.space_id,NEW.map_id,NEW.project_id,n,aid,av,k);
 RETURN NEW;
END $$;
CREATE TRIGGER anchor_created_feed AFTER INSERT ON anchors FOR EACH ROW EXECUTE FUNCTION append_anchor_feed();
CREATE TRIGGER anchor_edited_feed AFTER INSERT ON anchor_edits FOR EACH ROW EXECUTE FUNCTION append_anchor_feed();
CREATE FUNCTION read_spatial_feed(p_digest text,p_space text,p_map text,p_generation bigint,p_after bigint,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE; top_seq bigint; last_seq bigint; items jsonb;
BEGIN
 s:=anchor_session(p_digest,p_space,false);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR (p_generation IS NULL)<>(p_after IS NULL)
 OR p_generation<0 OR p_after<0 THEN RAISE EXCEPTION 'invalid cursor' USING ERRCODE='22023'; END IF;
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='P0002'; END IF;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 SELECT seq INTO top_seq FROM anchor_feed_heads WHERE space_id=p_space AND map_id=p_map AND project_id=s.project_id;
 top_seq:=coalesce(top_seq,0);
 IF p_generation IS NULL OR p_generation<>h.generation THEN
 RETURN jsonb_build_object('status','reset','mapRevision',h.head_revision,'frameId',h.frame_id,'generation',h.generation::text,'cursor',top_seq::text,'events','[]'::jsonb,'hasMore',false);
 END IF;
 IF p_after>top_seq THEN RAISE EXCEPTION 'invalid cursor' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('cursor',e.seq::text,'anchorId',e.anchor_id,'anchorVersion',e.anchor_version::text,'kind',e.kind) ORDER BY e.seq),'[]'::jsonb),coalesce(max(e.seq),p_after)
 INTO items,last_seq FROM (
 SELECT seq,anchor_id,anchor_version,kind FROM anchor_feed_events
 WHERE space_id=p_space AND map_id=p_map AND project_id=s.project_id AND seq>p_after ORDER BY seq LIMIT p_limit
 ) e;
 RETURN jsonb_build_object('status','ok','mapRevision',h.head_revision,'frameId',h.frame_id,'generation',h.generation::text,'cursor',last_seq::text,'events',items,'hasMore',last_seq<top_seq);
END $$;
REVOKE ALL ON TABLE anchor_feed_heads,anchor_feed_events FROM PUBLIC;
REVOKE ALL ON FUNCTION append_anchor_feed(),read_spatial_feed(text,text,text,bigint,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION read_spatial_feed(text,text,text,bigint,bigint,integer) TO ar_map_api;
COMMIT;
