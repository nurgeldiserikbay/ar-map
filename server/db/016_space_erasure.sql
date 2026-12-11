BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Tombstones prevent reuse of erased space IDs. No map, actor or pose data.
CREATE TABLE erased_spaces (
 space_id text PRIMARY KEY REFERENCES spaces(id),
 erased_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Only trusted control operators, never the API or identity service.
-- This function deliberately exposes no map body or anchor geometry.
CREATE FUNCTION control_erasure_plan(p_space text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE manifest jsonb;
BEGIN
 PERFORM 1 FROM spaces WHERE id=p_space AND revoked_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'space must be revoked' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM erased_spaces WHERE space_id=p_space) THEN
  RETURN jsonb_build_object('spaceId',p_space,'state','erased');
 END IF;
 SELECT jsonb_build_object('spaceId',p_space,'state','revoked','blobs',coalesce(
 jsonb_agg(jsonb_build_object('spaceId',r.space_id,'mapId',r.map_id,'revision_id',r.id,'digest',c.digest,'bytes',c.bytes)
 ORDER BY r.map_id COLLATE "C",r.id COLLATE "C"),'[]'::jsonb))
 INTO manifest FROM revisions r JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
 WHERE r.space_id=p_space;
 RETURN manifest||jsonb_build_object('planDigest',encode(sha256(convert_to(manifest::text,'UTF8')),'hex'));
END $$;
-- Explicit operator attestation is NOT proof of external deletion.
-- Drain every API replica and storage writer before clearing all external
-- copies. Then use exact planDigest; never run this from an HTTP request.
CREATE FUNCTION control_erase_space(p_space text,p_plan_digest text,p_copies_cleared boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE plan jsonb;
BEGIN
 plan:=control_erasure_plan(p_space);
 IF plan->>'state'='erased' THEN RETURN false; END IF;
 IF p_copies_cleared IS DISTINCT FROM true OR p_plan_digest IS DISTINCT FROM plan->>'planDigest'
 THEN RAISE EXCEPTION 'external cleanup confirmation or plan mismatch' USING ERRCODE='22023'; END IF;
 DELETE FROM anchor_feed_events WHERE space_id=p_space;
 DELETE FROM anchor_feed_heads WHERE space_id=p_space;
 DELETE FROM anchor_edits WHERE space_id=p_space;
 DELETE FROM anchors WHERE space_id=p_space;
 DELETE FROM map_events WHERE space_id=p_space;
 DELETE FROM ingestion_keys WHERE space_id=p_space;
 DELETE FROM candidate_payloads WHERE space_id=p_space;
 -- Break the two cyclic FK references before deleting revisions.
 UPDATE maps SET head_revision=NULL WHERE space_id=p_space;
 UPDATE candidates SET base_revision=NULL WHERE space_id=p_space;
 DELETE FROM revisions WHERE space_id=p_space;
 DELETE FROM candidates WHERE space_id=p_space;
 DELETE FROM maps WHERE space_id=p_space;
 DELETE FROM space_admin_events WHERE space_id=p_space;
 DELETE FROM space_members WHERE space_id=p_space;
 DELETE FROM project_spaces WHERE space_id=p_space;
 -- Project-space lifetime budgets deliberately retain consumed slots.
 DELETE FROM resource_quotas WHERE scope_id=p_space AND kind<>'project_spaces';
 INSERT INTO erased_spaces(space_id) VALUES(p_space);
 RETURN true;
END $$;
REVOKE ALL ON TABLE erased_spaces FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
REVOKE ALL ON FUNCTION control_erasure_plan(text),control_erase_space(text,text,boolean) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange;
GRANT EXECUTE ON FUNCTION control_erasure_plan(text),control_erase_space(text,text,boolean) TO ar_map_control;
COMMIT;
