\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('p');
SELECT ar_map.control_set_actor('p','o',false,true,true);
SELECT ar_map.control_set_actor('p','a',false,true,true);
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','o','so',repeat('a',64),900);
SELECT ar_map.issue_session('p','a','sa',repeat('b',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$
BEGIN
 PERFORM ar_map.create_space(repeat('a',64),'s','home');
 PERFORM ar_map.create_space(repeat('a',64),'keep','home');
 PERFORM ar_map.create_empty_map(repeat('a',64),'keep','m','f');
 PERFORM ar_map.set_space_member(repeat('a',64),'s','a','contributor');
 PERFORM ar_map.create_empty_map(repeat('a',64),'s','m','f');
 PERFORM ar_map.ingest_candidate(repeat('b',64),'s','m','f',NULL,0,'device','k','c1',convert_to('{}','UTF8'));
 PERFORM ar_map.manage_review(repeat('a',64),'s','m','c1',true);
 PERFORM ar_map.manage_publish(repeat('a',64),'s','m','c1',NULL,0,'r1');
 PERFORM ar_map.create_anchor(repeat('b',64),'s','m','f','r1',1,ARRAY[1.,2.,3.]::double precision[],ARRAY[0.,0.,0.,1.]::double precision[],'ak','a1');
 PERFORM ar_map.mutate_anchor(repeat('b',64),'s','m','a1','r1',1,1,true,NULL,NULL);
 PERFORM ar_map.ingest_candidate(repeat('b',64),'s','m','f','r1',1,'device','k2','c2',convert_to('{"v":2}','UTF8'));
 PERFORM ar_map.manage_review(repeat('a',64),'s','m','c2',true);
 PERFORM ar_map.manage_publish(repeat('a',64),'s','m','c2','r1',1,'r2');
 PERFORM ar_map.manage_rollback(repeat('a',64),'s','m','r2',2,'r1');
 BEGIN PERFORM ar_map.control_erasure_plan('s');RAISE EXCEPTION 'api plan';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM ar_map.revoke_space(repeat('a',64),'s');
 BEGIN PERFORM ar_map.read_published_map(repeat('a',64),'s','m');RAISE EXCEPTION 'revoked read';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_control;
DO $$
DECLARE plan jsonb;
BEGIN
 BEGIN PERFORM ar_map.control_erasure_plan('keep');RAISE EXCEPTION 'active plan';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 plan:=ar_map.control_erasure_plan('s');
 IF jsonb_array_length(plan->'blobs')<>2 OR plan#>>'{blobs,0,revision_id}'<>'r1' OR plan#>>'{blobs,1,revision_id}'<>'r2' THEN RAISE EXCEPTION 'incomplete manifest';END IF;
 BEGIN PERFORM ar_map.control_erase_space('s',plan->>'planDigest',false);RAISE EXCEPTION 'missing confirmation';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM ar_map.control_erase_space('s',repeat('0',64),true);RAISE EXCEPTION 'wrong manifest';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 IF NOT ar_map.control_erase_space('s',plan->>'planDigest',true) THEN RAISE EXCEPTION 'purge failed';END IF;
 IF ar_map.control_erase_space('s',plan->>'planDigest',true) THEN RAISE EXCEPTION 'repeat purge';END IF;
 IF ar_map.control_erasure_plan('s')->>'state'<>'erased' THEN RAISE EXCEPTION 'receipt';END IF;
END $$;
RESET ROLE;
DO $$
DECLARE tbl text; n bigint;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['anchor_feed_events','anchor_feed_heads','anchor_edits','anchors','map_events','ingestion_keys','candidate_payloads','revisions','candidates','maps','space_admin_events','space_members','project_spaces'] LOOP
  EXECUTE format('SELECT count(*) FROM ar_map.%I WHERE space_id=$1',tbl) INTO n USING 's';
  IF n<>0 THEN RAISE EXCEPTION 'residual rows in %',tbl; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM spaces WHERE id='s' AND revoked_at IS NOT NULL) OR NOT EXISTS(SELECT 1 FROM erased_spaces WHERE space_id='s') THEN RAISE EXCEPTION 'missing tombstone';END IF;
 IF NOT EXISTS(SELECT 1 FROM maps WHERE space_id='keep' AND id='m') THEN RAISE EXCEPTION 'cross-space deletion';END IF;
 IF EXISTS(SELECT 1 FROM resource_quotas WHERE scope_id='s' AND kind<>'project_spaces') THEN RAISE EXCEPTION 'space counters retained';END IF;
END $$;
RESET ROLE;
ROLLBACK;
