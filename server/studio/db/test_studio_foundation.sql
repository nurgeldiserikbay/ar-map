\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('studio-p');
SELECT ar_map.control_create_project('studio-other');
SELECT ar_map.control_set_actor('studio-p','owner',false,true,true);
SELECT ar_map.control_set_actor('studio-p','worker',false,true,true);
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('studio-p','owner','studio-owner',repeat('a',64),900);
SELECT ar_map.issue_session('studio-p','worker','studio-worker',repeat('b',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.create_space(repeat('a',64),'studio-space','home');
SELECT ar_map.create_space(repeat('a',64),'studio-keep','home');
SELECT ar_map.create_empty_map(repeat('a',64),'studio-space','map','frame');
SELECT ar_map.create_empty_map(repeat('a',64),'studio-keep','map','frame');
SELECT ar_map.set_space_member(repeat('a',64),'studio-space','worker','contributor');
SELECT ar_map.ingest_candidate(repeat('b',64),'studio-space','map','frame',NULL,0,'device','studio-key','studio-candidate',convert_to('{}','UTF8'));
DO $$
BEGIN
 BEGIN PERFORM 1 FROM ar_map.studio_tasks; RAISE EXCEPTION 'API can read tasks'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM ar_map.studio_receipts; RAISE EXCEPTION 'API can read receipts'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_owner;
INSERT INTO studio_tasks(project_id,task_id,space_id,map_id,frame_id,generation,assignee_id,created_by) VALUES
 ('studio-p','t1','studio-space','map','frame',0,'worker','owner'),
 ('studio-p','t2','studio-space','map','frame',0,'worker','owner'),
 ('studio-p','keep','studio-keep','map','frame',0,'worker','owner');
INSERT INTO studio_receipts(project_id,task_id,space_id,map_id,actor_id,candidate_id,capture_id,map_digest,manifest_digest,manifest)
 VALUES('studio-p','t1','studio-space','map','worker','studio-candidate','capture',encode(sha256(convert_to('{}','UTF8')),'hex'),repeat('c',64),'{}');
DO $$
BEGIN
 BEGIN
 INSERT INTO studio_tasks(project_id,task_id,space_id,map_id,frame_id,generation,assignee_id,created_by)
 VALUES('studio-other','bad','studio-space','map','frame',0,'worker','owner');
 RAISE EXCEPTION 'cross-project task'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
 INSERT INTO studio_receipts(project_id,task_id,space_id,map_id,actor_id,candidate_id,capture_id,map_digest,manifest_digest,manifest)
 VALUES('studio-p','t2','studio-space','map','other','studio-candidate','capture2',repeat('a',64),repeat('b',64),'{}');
 RAISE EXCEPTION 'wrong actor receipt'; EXCEPTION WHEN foreign_key_violation OR unique_violation THEN NULL; END;
 BEGIN
 INSERT INTO studio_receipts(project_id,task_id,space_id,map_id,actor_id,candidate_id,capture_id,map_digest,manifest_digest,manifest)
 VALUES('studio-p','t2','studio-space','map','worker','studio-candidate','capture2',repeat('a',64),repeat('b',64),'{}');
 RAISE EXCEPTION 'candidate reused'; EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.revoke_space(repeat('a',64),'studio-space');
RESET ROLE;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_erase_space('studio-space',ar_map.control_erasure_plan('studio-space')->>'planDigest',true);
RESET ROLE;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM studio_tasks WHERE space_id='studio-space') OR EXISTS(SELECT 1 FROM studio_receipts WHERE space_id='studio-space') THEN RAISE EXCEPTION 'studio erasure residue'; END IF;
 IF NOT EXISTS(SELECT 1 FROM studio_tasks WHERE space_id='studio-keep') THEN RAISE EXCEPTION 'cross-space erasure'; END IF;
END $$;
ROLLBACK;
\echo STUDIO_DB_FOUNDATION_OK
