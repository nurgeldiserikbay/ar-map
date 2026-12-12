BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Audit 2026-12-12 (docs/security/server-release-audit.md): P1-1, P1-4, P1-7.

-- P1-1. space_members.actor_id is project-local (the issuer's `sub`), and every
-- role check compares bare actor IDs. A space linked to two projects let an actor
-- of the second project inherit the first project's roles. Until membership is
-- project-qualified, a space belongs to exactly one project. Fails if any existing
-- space is already shared: resolve that manually before migrating.
CREATE UNIQUE INDEX project_spaces_one_project ON project_spaces(space_id);

-- P1-4. Lifetime budgets were never released, so one contributor could make a
-- space permanently unusable, and there was no project-wide storage budget.
-- New kinds: project budgets and per-actor budgets inside a space. Released when
-- data is physically purged (rejection, anchor deletion, erasure).
ALTER TABLE resource_quotas DROP CONSTRAINT resource_quotas_kind_check;
ALTER TABLE resource_quotas ADD CONSTRAINT resource_quotas_kind_check CHECK(kind IN (
 'project_spaces','space_maps','space_members','candidate_count','candidate_bytes','anchor_count','anchor_edits',
 'project_candidate_bytes','project_anchor_count','actor_pending_candidates','actor_anchor_count'));

-- Space-local actor scope. Space IDs and actor IDs never contain '/'.
CREATE FUNCTION actor_scope(p_space text,p_actor text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,ar_map,pg_temp AS $$ SELECT p_space||'/'||p_actor $$;

CREATE FUNCTION release_resource(p_kind text,p_scope text,p_units bigint)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF p_units IS NULL OR p_units<=0 THEN RETURN; END IF;
 UPDATE resource_quotas SET used=greatest(used-p_units,0) WHERE kind=p_kind AND scope_id=p_scope;
END $$;

CREATE FUNCTION anchor_deleted(p_space text,p_map text,p_project text,p_id text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,ar_map,pg_temp AS $$
 SELECT coalesce((SELECT e.deleted FROM anchor_edits e WHERE (e.space_id,e.map_id,e.project_id,e.anchor_id)=(p_space,p_map,p_project,p_id) ORDER BY e.version DESC LIMIT 1),false)
$$;

-- Live usage, recomputed from rows. Used to seed the new kinds and after erasure.
CREATE FUNCTION recount_space_quotas(p_space text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 UPDATE resource_quotas q SET used=x.n FROM (
  SELECT 'candidate_count' AS kind,count(*) AS n FROM candidates WHERE space_id=p_space AND state<>'rejected'
  UNION ALL SELECT 'candidate_bytes',coalesce(sum(bytes),0) FROM candidates WHERE space_id=p_space AND state<>'rejected'
  UNION ALL SELECT 'anchor_count',count(*) FROM anchors a WHERE a.space_id=p_space AND NOT anchor_deleted(a.space_id,a.map_id,a.project_id,a.id)
  UNION ALL SELECT 'anchor_edits',count(*) FROM anchor_edits WHERE space_id=p_space AND NOT deleted
 ) x WHERE q.kind=x.kind AND q.scope_id=p_space;
 DELETE FROM resource_quotas WHERE kind IN ('actor_pending_candidates','actor_anchor_count') AND scope_id LIKE p_space||'/%';
 INSERT INTO resource_quotas(kind,scope_id,used,max_units)
 SELECT 'actor_pending_candidates',actor_scope(p_space,submitter),count(*),16 FROM candidates WHERE space_id=p_space AND state='quarantined' GROUP BY submitter
 UNION ALL
 SELECT 'actor_anchor_count',actor_scope(p_space,creator),count(*),2000 FROM anchors a WHERE a.space_id=p_space AND NOT anchor_deleted(a.space_id,a.map_id,a.project_id,a.id) GROUP BY creator;
END $$;
CREATE FUNCTION recount_project_quotas(p_project text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 INSERT INTO resource_quotas(kind,scope_id,used,max_units)
 SELECT 'project_candidate_bytes',p_project,coalesce(sum(c.bytes),0),4294967296 FROM project_spaces ps JOIN candidates c ON c.space_id=ps.space_id WHERE ps.project_id=p_project AND c.state<>'rejected'
 UNION ALL
 SELECT 'project_anchor_count',p_project,count(*),100000 FROM anchors a WHERE a.project_id=p_project AND NOT anchor_deleted(a.space_id,a.map_id,a.project_id,a.id)
 ON CONFLICT(kind,scope_id) DO UPDATE SET used=excluded.used;
END $$;

CREATE OR REPLACE FUNCTION enforce_resource_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE proj text;
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'project_spaces' THEN PERFORM reserve_resource('project_spaces',NEW.project_id,1,100);
 WHEN 'maps' THEN PERFORM reserve_resource('space_maps',NEW.space_id,1,32);
 WHEN 'space_members' THEN PERFORM reserve_resource('space_members',NEW.space_id,1,128);
 WHEN 'candidates' THEN
  SELECT project_id INTO proj FROM project_spaces WHERE space_id=NEW.space_id;
  IF proj IS NULL THEN RAISE EXCEPTION 'space without project' USING ERRCODE='42501'; END IF;
  PERFORM reserve_resource('candidate_count',NEW.space_id,1,512);
  PERFORM reserve_resource('candidate_bytes',NEW.space_id,NEW.bytes,536870912);
  PERFORM reserve_resource('project_candidate_bytes',proj,NEW.bytes,4294967296);
  IF NEW.state='quarantined' THEN PERFORM reserve_resource('actor_pending_candidates',actor_scope(NEW.space_id,NEW.submitter),1,16); END IF;
 WHEN 'anchors' THEN
  PERFORM reserve_resource('anchor_count',NEW.space_id,1,10000);
  PERFORM reserve_resource('project_anchor_count',NEW.project_id,1,100000);
  PERFORM reserve_resource('actor_anchor_count',actor_scope(NEW.space_id,NEW.creator),1,2000);
 WHEN 'anchor_edits' THEN IF NOT NEW.deleted THEN PERFORM reserve_resource('anchor_edits',NEW.space_id,1,100000); END IF;
 ELSE RAISE EXCEPTION 'unexpected quota source';
 END CASE;
 RETURN NEW;
END $$;

-- P1-7. Physical purge. A rejected candidate can never be published, so its map
-- body is deleted; the candidate row stays for idempotency and audit.
CREATE FUNCTION purge_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE proj text;
BEGIN
 IF OLD.state='quarantined' AND NEW.state<>'quarantined' THEN
  PERFORM release_resource('actor_pending_candidates',actor_scope(NEW.space_id,NEW.submitter),1);
 END IF;
 IF NEW.state='rejected' AND OLD.state<>'rejected' THEN
  DELETE FROM candidate_payloads WHERE (space_id,map_id,candidate_id)=(NEW.space_id,NEW.map_id,NEW.id);
  SELECT project_id INTO proj FROM project_spaces WHERE space_id=NEW.space_id;
  PERFORM release_resource('candidate_count',NEW.space_id,1);
  PERFORM release_resource('candidate_bytes',NEW.space_id,NEW.bytes);
  PERFORM release_resource('project_candidate_bytes',proj,NEW.bytes);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER candidate_purge AFTER UPDATE OF state ON candidates FOR EACH ROW EXECUTE FUNCTION purge_candidate();

-- Deleting an anchor wipes its pose and its edit history. The anchor row remains
-- as a tombstone (pose = origin, identity rotation) for feed and FK integrity; the
-- final 'deleted' edit remains so versioned delete replays stay idempotent.
-- Consequence: replaying the original create key after deletion returns CONFLICT.
CREATE FUNCTION purge_deleted_anchor() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE live_edits bigint; c text;
BEGIN
 IF NOT NEW.deleted THEN RETURN NEW; END IF;
 WITH gone AS (DELETE FROM anchor_edits WHERE (space_id,map_id,project_id,anchor_id)=(NEW.space_id,NEW.map_id,NEW.project_id,NEW.anchor_id) AND version<NEW.version RETURNING deleted)
 SELECT count(*) FILTER(WHERE NOT deleted) INTO live_edits FROM gone;
 UPDATE anchors SET pose_t=ARRAY[0,0,0]::double precision[],pose_q=ARRAY[0,0,0,1]::double precision[]
  WHERE (space_id,map_id,project_id,id)=(NEW.space_id,NEW.map_id,NEW.project_id,NEW.anchor_id) RETURNING creator INTO c;
 PERFORM release_resource('anchor_edits',NEW.space_id,live_edits);
 PERFORM release_resource('anchor_count',NEW.space_id,1);
 PERFORM release_resource('project_anchor_count',NEW.project_id,1);
 PERFORM release_resource('actor_anchor_count',actor_scope(NEW.space_id,c),1);
 RETURN NEW;
END $$;
CREATE TRIGGER anchor_delete_purge AFTER INSERT ON anchor_edits FOR EACH ROW EXECUTE FUNCTION purge_deleted_anchor();

-- Erasure removes a space's rows; keep project and actor budgets consistent.
CREATE FUNCTION release_erased_space() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 DELETE FROM resource_quotas WHERE kind IN ('actor_pending_candidates','actor_anchor_count') AND scope_id LIKE OLD.space_id||'/%';
 PERFORM recount_project_quotas(OLD.project_id);
 RETURN OLD;
END $$;
CREATE TRIGGER project_space_release AFTER DELETE ON project_spaces FOR EACH ROW EXECUTE FUNCTION release_erased_space();

-- Retention for maps that can never be published: candidates still quarantined or
-- accepted whose base generation is behind the map head, older than p_older.
-- Marked rejected by a reviewer ID that cannot be an actor ID, which purges bodies.
CREATE FUNCTION control_purge_stale_candidates(p_older interval)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE m record; n integer:=0; k integer;
BEGIN
 IF p_older IS NULL OR p_older<interval '1 hour' THEN RAISE EXCEPTION 'retention too short' USING ERRCODE='22023'; END IF;
 FOR m IN SELECT space_id,id,generation FROM maps ORDER BY space_id COLLATE "C",id COLLATE "C" LOOP
  PERFORM 1 FROM maps WHERE space_id=m.space_id AND id=m.id FOR UPDATE;
  UPDATE candidates c SET state='rejected',reviewed_by='~retention'
   FROM maps h WHERE h.space_id=m.space_id AND h.id=m.id AND (c.space_id,c.map_id)=(h.space_id,h.id)
   AND c.state IN ('quarantined','accepted') AND c.base_generation<h.generation AND c.created_at<clock_timestamp()-p_older;
  GET DIAGNOSTICS k=ROW_COUNT;n:=n+k;
 END LOOP;
 RETURN n;
END $$;

-- Seed: purge data that earlier versions kept, then recount every budget.
DELETE FROM candidate_payloads p USING candidates c
 WHERE (c.space_id,c.map_id,c.id)=(p.space_id,p.map_id,p.candidate_id) AND c.state='rejected';
DELETE FROM anchor_edits e WHERE NOT e.deleted AND anchor_deleted(e.space_id,e.map_id,e.project_id,e.anchor_id);
DELETE FROM anchor_edits e WHERE e.deleted AND EXISTS(SELECT 1 FROM anchor_edits x WHERE (x.space_id,x.map_id,x.project_id,x.anchor_id)=(e.space_id,e.map_id,e.project_id,e.anchor_id) AND x.version>e.version);
UPDATE anchors a SET pose_t=ARRAY[0,0,0]::double precision[],pose_q=ARRAY[0,0,0,1]::double precision[]
 WHERE anchor_deleted(a.space_id,a.map_id,a.project_id,a.id);
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT id FROM spaces LOOP PERFORM recount_space_quotas(r.id); END LOOP;
 FOR r IN SELECT id FROM projects LOOP PERFORM recount_project_quotas(r.id); END LOOP;
END $$;

CREATE OR REPLACE FUNCTION runtime_schema_version() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
 SELECT CASE WHEN held THEN 0 ELSE 20 END FROM recovery_state WHERE singleton
$$;
REVOKE ALL ON FUNCTION actor_scope(text,text),release_resource(text,text,bigint),recount_space_quotas(text),recount_project_quotas(text),anchor_deleted(text,text,text,text),purge_candidate(),purge_deleted_anchor(),release_erased_space(),control_purge_stale_candidates(interval) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
GRANT EXECUTE ON FUNCTION control_purge_stale_candidates(interval) TO ar_map_control;
COMMIT;
