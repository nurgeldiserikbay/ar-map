\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO projects(id) VALUES('p'),('q');
INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('p','o',false,true),('p','a',false,true),('q','o',false,true);
-- Small budgets so limits are reachable: per-actor pending 2, per-actor anchors 1, project bytes 6.
INSERT INTO resource_quotas VALUES('actor_pending_candidates','s/a',0,2),('actor_anchor_count','s/a',0,1),('project_candidate_bytes','p',0,6);
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','o','o',repeat('a',64),900);
SELECT ar_map.issue_session('p','a','a',repeat('b',64),900);
SELECT ar_map.issue_session('q','o','qo',repeat('c',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$
DECLARE t double precision[]:=ARRAY[1.,2.,3.]; q double precision[]:=ARRAY[0.,0.,0.,1.]; o text:=repeat('a',64); a text:=repeat('b',64);
BEGIN
 PERFORM ar_map.create_space(o,'s','home');
 PERFORM ar_map.set_space_member(o,'s','a','contributor');
 PERFORM ar_map.create_empty_map(o,'s','m','f');
 PERFORM ar_map.ingest_candidate(a,'s','m','f',NULL,0,'device','k1','c1',convert_to('{}','UTF8'));
 PERFORM ar_map.ingest_candidate(a,'s','m','f',NULL,0,'device','k2','c2',convert_to('{}','UTF8'));
 -- One actor cannot flood the review queue.
 BEGIN PERFORM ar_map.ingest_candidate(a,'s','m','f',NULL,0,'device','k3','c3',convert_to('{}','UTF8'));RAISE EXCEPTION 'pending limit';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 -- Rejection frees the actor slot and the bytes: a new submission fits again.
 PERFORM ar_map.manage_review(o,'s','m','c2',false);
 PERFORM ar_map.ingest_candidate(a,'s','m','f',NULL,0,'device','k3','c3',convert_to('{}','UTF8'));
 -- Project byte budget: live bytes 4 + 2 = 6 = cap, the next 2 bytes exceed it.
 PERFORM ar_map.ingest_candidate(o,'s','m','f',NULL,0,'device','k4','c4',convert_to('{}','UTF8'));
 BEGIN PERFORM ar_map.ingest_candidate(o,'s','m','f',NULL,0,'device','k5','c5',convert_to('{}','UTF8'));RAISE EXCEPTION 'project byte limit';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 PERFORM ar_map.manage_review(o,'s','m','c1',true);
 PERFORM ar_map.manage_publish(o,'s','m','c1',NULL,0,'r1');
 PERFORM ar_map.create_anchor(a,'s','m','f','r1',1,t,q,'ak1','a1');
 BEGIN PERFORM ar_map.create_anchor(a,'s','m','f','r1',1,t,q,'ak2','a2');RAISE EXCEPTION 'actor anchor limit';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 PERFORM ar_map.mutate_anchor(a,'s','m','a1','r1',1,1,false,ARRAY[4.,5.,6.],q);
 PERFORM ar_map.mutate_anchor(a,'s','m','a1','r1',1,2,true,NULL,NULL);
 -- Versioned delete replay stays idempotent after the purge.
 IF ar_map.mutate_anchor(a,'s','m','a1','r1',1,2,true,NULL,NULL)<>3 THEN RAISE EXCEPTION 'delete replay';END IF;
 -- Deletion released the actor anchor slot.
 PERFORM ar_map.create_anchor(a,'s','m','f','r1',1,t,q,'ak2','a2');
 -- Another project's session with the same actor ID has no access to this space.
 BEGIN PERFORM ar_map.read_published_map(repeat('c',64),'s','m');RAISE EXCEPTION 'cross project read';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.control_purge_stale_candidates(interval '1 day');RAISE EXCEPTION 'api purge';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN
 -- P1-1: a space cannot be linked to a second project.
 BEGIN INSERT INTO project_spaces VALUES('q','s');RAISE EXCEPTION 'shared space accepted';EXCEPTION WHEN unique_violation THEN NULL;END;
 -- P1-7: rejected bodies, deleted poses and pre-delete edits are gone.
 IF EXISTS(SELECT 1 FROM candidate_payloads WHERE candidate_id='c2') OR NOT EXISTS(SELECT 1 FROM candidate_payloads WHERE candidate_id='c3') THEN RAISE EXCEPTION 'payload purge';END IF;
 IF (SELECT pose_t FROM anchors WHERE id='a1')<>ARRAY[0,0,0]::double precision[] THEN RAISE EXCEPTION 'pose kept';END IF;
 IF (SELECT count(*) FROM anchor_edits WHERE anchor_id='a1')<>1 OR NOT (SELECT deleted FROM anchor_edits WHERE anchor_id='a1') THEN RAISE EXCEPTION 'edit history kept';END IF;
 IF (SELECT used FROM resource_quotas WHERE kind='candidate_count' AND scope_id='s')<>3
 OR (SELECT used FROM resource_quotas WHERE kind='project_candidate_bytes' AND scope_id='p')<>6
 OR (SELECT used FROM resource_quotas WHERE kind='actor_pending_candidates' AND scope_id='s/a')<>1
 OR (SELECT used FROM resource_quotas WHERE kind='anchor_count' AND scope_id='s')<>1
 OR (SELECT used FROM resource_quotas WHERE kind='project_anchor_count' AND scope_id='p')<>1
 OR (SELECT used FROM resource_quotas WHERE kind='anchor_edits' AND scope_id='s')<>0 THEN RAISE EXCEPTION 'counter drift';END IF;
 IF ar_map.runtime_schema_version()<>20 THEN RAISE EXCEPTION 'schema version';END IF;
END $$;
-- Retention: c3 is on generation 0, head is now 1, so it can never be published.
UPDATE ar_map.candidates SET created_at=created_at-interval '2 days' WHERE id='c3';
SET LOCAL ROLE ar_map_control;
DO $$ BEGIN
 BEGIN PERFORM ar_map.control_purge_stale_candidates(interval '1 minute');RAISE EXCEPTION 'short retention';EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 IF ar_map.control_purge_stale_candidates(interval '1 day')<>1 THEN RAISE EXCEPTION 'stale purge count';END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM candidate_payloads WHERE candidate_id='c3') OR (SELECT state FROM candidates WHERE id='c3')<>'rejected'
 OR NOT EXISTS(SELECT 1 FROM candidate_payloads WHERE candidate_id='c1') THEN RAISE EXCEPTION 'retention purge';END IF;
 IF (SELECT used FROM resource_quotas WHERE kind='actor_pending_candidates' AND scope_id='s/a')<>0 THEN RAISE EXCEPTION 'pending release';END IF;
END $$;
-- Erasure returns the project's budgets.
UPDATE ar_map.spaces SET revoked_at=clock_timestamp() WHERE id='s';
SELECT ar_map.control_erase_space('s',ar_map.control_erasure_plan('s')->>'planDigest',true);
DO $$ BEGIN
 IF (SELECT used FROM resource_quotas WHERE kind='project_candidate_bytes' AND scope_id='p')<>0
 OR (SELECT used FROM resource_quotas WHERE kind='project_anchor_count' AND scope_id='p')<>0
 OR EXISTS(SELECT 1 FROM resource_quotas WHERE scope_id LIKE 's/%') THEN RAISE EXCEPTION 'erasure release';END IF;
END $$;
ROLLBACK;
