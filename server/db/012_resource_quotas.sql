BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Lifetime storage budgets, not request rate limits. Existing over-budget
-- resources remain readable; new allocations fail until operator action.
CREATE TABLE resource_quotas (
 kind text NOT NULL CHECK(kind IN ('project_spaces','space_maps','space_members','candidate_count','candidate_bytes','anchor_count','anchor_edits')),
 scope_id text NOT NULL,
 used bigint NOT NULL CHECK(used>=0),
 max_units bigint NOT NULL CHECK(max_units>=0),
 PRIMARY KEY(kind,scope_id)
);
-- Seed existing resources before installing triggers. Migration is exclusive
-- with writers (lock tables in a maintenance window).
LOCK TABLE project_spaces, maps, space_members, candidates, anchors, anchor_edits IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO resource_quotas SELECT 'project_spaces',project_id,count(*),100 FROM project_spaces GROUP BY project_id;
INSERT INTO resource_quotas SELECT 'space_maps',space_id,count(*),32 FROM maps GROUP BY space_id;
INSERT INTO resource_quotas SELECT 'space_members',space_id,count(*),128 FROM space_members GROUP BY space_id;
INSERT INTO resource_quotas SELECT 'candidate_count',space_id,count(*),512 FROM candidates GROUP BY space_id;
INSERT INTO resource_quotas SELECT 'candidate_bytes',space_id,sum(bytes::bigint),536870912 FROM candidates GROUP BY space_id;
INSERT INTO resource_quotas SELECT 'anchor_count',space_id,count(*),10000 FROM anchors GROUP BY space_id;
INSERT INTO resource_quotas SELECT 'anchor_edits',space_id,count(*),100000 FROM anchor_edits WHERE NOT deleted GROUP BY space_id;

CREATE FUNCTION reserve_resource(p_kind text,p_scope text,p_units bigint,p_default bigint)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF p_units IS NULL OR p_units<=0 OR p_units>p_default THEN RAISE EXCEPTION 'quota exceeded' USING ERRCODE='P0429'; END IF;
 INSERT INTO resource_quotas(kind,scope_id,used,max_units) VALUES(p_kind,p_scope,p_units,p_default)
 ON CONFLICT(kind,scope_id) DO UPDATE SET used=resource_quotas.used+p_units
 WHERE resource_quotas.used<=resource_quotas.max_units-p_units;
 IF NOT FOUND THEN RAISE EXCEPTION 'quota exceeded' USING ERRCODE='P0429'; END IF;
END $$;
CREATE FUNCTION enforce_resource_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'project_spaces' THEN PERFORM reserve_resource('project_spaces',NEW.project_id,1,100);
 WHEN 'maps' THEN PERFORM reserve_resource('space_maps',NEW.space_id,1,32);
 WHEN 'space_members' THEN PERFORM reserve_resource('space_members',NEW.space_id,1,128);
 WHEN 'candidates' THEN
  PERFORM reserve_resource('candidate_count',NEW.space_id,1,512);
  PERFORM reserve_resource('candidate_bytes',NEW.space_id,NEW.bytes,536870912);
 WHEN 'anchors' THEN PERFORM reserve_resource('anchor_count',NEW.space_id,1,10000);
 WHEN 'anchor_edits' THEN IF NOT NEW.deleted THEN PERFORM reserve_resource('anchor_edits',NEW.space_id,1,100000); END IF;
 ELSE RAISE EXCEPTION 'unexpected quota source';
 END CASE;
 RETURN NEW;
END $$;
CREATE FUNCTION release_member_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 UPDATE resource_quotas SET used=used-1 WHERE kind='space_members' AND scope_id=OLD.space_id AND used>0;
 IF NOT FOUND THEN RAISE EXCEPTION 'quota accounting mismatch'; END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER quota_project_spaces AFTER INSERT ON project_spaces FOR EACH ROW EXECUTE FUNCTION enforce_resource_quota();
CREATE TRIGGER quota_maps AFTER INSERT ON maps FOR EACH ROW EXECUTE FUNCTION enforce_resource_quota();
CREATE TRIGGER quota_members AFTER INSERT ON space_members FOR EACH ROW EXECUTE FUNCTION enforce_resource_quota();
CREATE TRIGGER quota_members_release AFTER DELETE ON space_members FOR EACH ROW EXECUTE FUNCTION release_member_quota();
CREATE TRIGGER quota_candidates AFTER INSERT ON candidates FOR EACH ROW EXECUTE FUNCTION enforce_resource_quota();
CREATE TRIGGER quota_anchors AFTER INSERT ON anchors FOR EACH ROW EXECUTE FUNCTION enforce_resource_quota();
CREATE TRIGGER quota_anchor_edits AFTER INSERT ON anchor_edits FOR EACH ROW EXECUTE FUNCTION enforce_resource_quota();
REVOKE ALL ON TABLE resource_quotas FROM PUBLIC,ar_map_api,ar_map_identity;
REVOKE ALL ON FUNCTION reserve_resource(text,text,bigint,bigint),enforce_resource_quota(),release_member_quota() FROM PUBLIC,ar_map_api,ar_map_identity;
COMMIT;
