\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
SELECT ar_map.control_create_project('studio-read');
SELECT ar_map.control_create_project('studio-read-other');
SELECT ar_map.control_set_actor('studio-read','owner',false,true,true);
SELECT ar_map.control_set_actor('studio-read','worker',false,true,true);
SELECT ar_map.control_set_actor('studio-read','reviewer',false,true,true);
SELECT ar_map.control_set_actor('studio-read','peer',false,true,true);
SELECT ar_map.control_set_actor('studio-read-other','outsider',false,true,true);
SELECT ar_map.issue_session('studio-read','owner','read-owner',repeat('a',64),900);
SELECT ar_map.issue_session('studio-read','worker','read-worker',repeat('b',64),900);
SELECT ar_map.issue_session('studio-read','reviewer','read-reviewer',repeat('c',64),900);
SELECT ar_map.issue_session('studio-read','peer','read-peer',repeat('d',64),900);
SELECT ar_map.issue_session('studio-read-other','outsider','read-outsider',repeat('e',64),900);
SELECT ar_map.create_space(repeat('a',64),'read-space','home');
SELECT ar_map.create_empty_map(repeat('a',64),'read-space','map','frame');
SELECT ar_map.create_empty_map(repeat('a',64),'read-space','other-map','other-frame');
SELECT ar_map.set_space_member(repeat('a',64),'read-space','worker','reviewer');
SELECT ar_map.set_space_member(repeat('a',64),'read-space','reviewer','reviewer');
SELECT ar_map.set_space_member(repeat('a',64),'read-space','peer','contributor');
SELECT ar_map.studio_assign(repeat('a',64),'read-space','map','t','worker','frame',NULL,0);
SELECT ar_map.studio_assign(repeat('a',64),'read-space','map','open','peer','frame',NULL,0);
SELECT ar_map.studio_assign(repeat('a',64),'read-space','map','cancel','worker','frame',NULL,0);
SELECT ar_map.studio_assign(repeat('a',64),'read-space','other-map','other','worker','other-frame',NULL,0);
SELECT ar_map.studio_cancel(repeat('a',64),'read-space','map','cancel');
DO $$
DECLARE b bytea:=convert_to('{}','UTF8'); m jsonb;
BEGIN
 m:=jsonb_build_object('taskId','t','captureId','capture','spaceId','read-space','mapId','map','frameId','frame','baseRevision',NULL,'generation',0,'mapSha256',encode(sha256(b),'hex'));
 PERFORM studio_submit(repeat('b',64),'read-space','map','t','capture',repeat('f',64),m,'candidate',b);
END $$;
-- No permanent runtime grant: test-only transaction.
SET LOCAL ROLE ar_map_api;
DO $$ BEGIN
 BEGIN PERFORM studio_list_tasks(repeat('b',64),'read-space','map','mine'); RAISE EXCEPTION 'premature grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_review_payload(repeat('c',64),'read-space','map','candidate'); RAISE EXCEPTION 'premature payload grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
GRANT EXECUTE ON FUNCTION studio_review_payload(text,text,text,text) TO ar_map_api;
GRANT EXECUTE ON FUNCTION studio_list_tasks(text,text,text,text) TO ar_map_api;
GRANT EXECUTE ON FUNCTION studio_list_workers(text,text,text,text,integer) TO ar_map_api;
SET LOCAL ROLE ar_map_api;
DO $$
BEGIN
 IF (SELECT array_agg(actor_id||':'||role ORDER BY actor_id COLLATE "C") FROM studio_list_workers(repeat('a',64),'read-space','map',NULL,1)) IS DISTINCT FROM ARRAY['owner:owner','peer:contributor'] THEN RAISE EXCEPTION 'workers first page'; END IF;
 IF (SELECT array_agg(actor_id ORDER BY actor_id COLLATE "C") FROM studio_list_workers(repeat('a',64),'read-space','map','peer',100)) IS DISTINCT FROM ARRAY['reviewer','worker'] THEN RAISE EXCEPTION 'workers cursor'; END IF;
 BEGIN PERFORM studio_list_workers(repeat('c',64),'read-space','map',NULL,100); RAISE EXCEPTION 'reviewer workers'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_list_workers(repeat('e',64),'read-space','map',NULL,100); RAISE EXCEPTION 'foreign workers'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_list_workers(repeat('a',64),'read-space','missing',NULL,100); RAISE EXCEPTION 'missing map workers'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT array_agg(task_id||':'||status ORDER BY task_id) FROM studio_list_tasks(repeat('b',64),'read-space','map','mine')) IS DISTINCT FROM ARRAY['cancel:cancelled','t:quarantined'] THEN RAISE EXCEPTION 'worker scope/state'; END IF;
 IF (SELECT array_agg(task_id) FROM studio_list_tasks(repeat('d',64),'read-space','map','mine')) IS DISTINCT FROM ARRAY['open'] THEN RAISE EXCEPTION 'peer scope'; END IF;
 IF (SELECT array_agg(task_id||':'||assignee_id ORDER BY task_id) FROM studio_list_tasks(repeat('a',64),'read-space','map','owner')) IS DISTINCT FROM ARRAY['cancel:worker','open:peer','t:worker'] THEN RAISE EXCEPTION 'owner assignment scope'; END IF;
 IF EXISTS(SELECT 1 FROM studio_list_tasks(repeat('b',64),'read-space','map','mine') WHERE assignee_id IS NOT NULL) THEN RAISE EXCEPTION 'worker assignee disclosure'; END IF;
 IF EXISTS(SELECT 1 FROM studio_list_tasks(repeat('c',64),'read-space','map','review') WHERE assignee_id IS NOT NULL) THEN RAISE EXCEPTION 'review assignee disclosure'; END IF;
 BEGIN PERFORM studio_list_tasks(repeat('c',64),'read-space','map','owner'); RAISE EXCEPTION 'reviewer owner list'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_list_tasks(repeat('d',64),'read-space','map','owner'); RAISE EXCEPTION 'contributor owner list'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_list_tasks(repeat('e',64),'read-space','map','owner'); RAISE EXCEPTION 'foreign owner list'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF EXISTS(SELECT 1 FROM studio_list_tasks(repeat('b',64),'read-space','map','review')) THEN RAISE EXCEPTION 'own review'; END IF;
 IF (SELECT array_agg(candidate_id) FROM studio_list_tasks(repeat('c',64),'read-space','map','review')) IS DISTINCT FROM ARRAY['candidate'] THEN RAISE EXCEPTION 'review scope'; END IF;
 BEGIN PERFORM studio_list_tasks(repeat('d',64),'read-space','map','review'); RAISE EXCEPTION 'contributor review'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_list_tasks(repeat('e',64),'read-space','map','mine'); RAISE EXCEPTION 'foreign project'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_list_tasks(repeat('b',64),'read-space','map','all'); RAISE EXCEPTION 'unknown mode'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF (SELECT body FROM studio_review_payload(repeat('c',64),'read-space','map','candidate')) IS DISTINCT FROM convert_to('{}','UTF8') THEN RAISE EXCEPTION 'payload bytes'; END IF;
 IF (SELECT manifest->>'captureId' FROM studio_review_payload(repeat('c',64),'read-space','map','candidate')) IS DISTINCT FROM 'capture' THEN RAISE EXCEPTION 'manifest scope'; END IF;
 IF (SELECT manifest_digest FROM studio_review_payload(repeat('c',64),'read-space','map','candidate')) IS DISTINCT FROM repeat('f',64) THEN RAISE EXCEPTION 'manifest digest'; END IF;
 IF EXISTS(SELECT 1 FROM studio_review_payload(repeat('b',64),'read-space','map','candidate')) THEN RAISE EXCEPTION 'own payload'; END IF;
 IF EXISTS(SELECT 1 FROM studio_review_payload(repeat('c',64),'read-space','other-map','candidate')) THEN RAISE EXCEPTION 'wrong map payload'; END IF;
 BEGIN PERFORM studio_review_payload(repeat('d',64),'read-space','map','candidate'); RAISE EXCEPTION 'contributor payload'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_review_payload(repeat('e',64),'read-space','map','candidate'); RAISE EXCEPTION 'foreign project payload'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM manage_review(repeat('c',64),'read-space','map','candidate',true);
 IF EXISTS(SELECT 1 FROM studio_list_tasks(repeat('c',64),'read-space','map','review')) THEN RAISE EXCEPTION 'accepted in queue'; END IF;
 IF EXISTS(SELECT 1 FROM studio_review_payload(repeat('c',64),'read-space','map','candidate')) THEN RAISE EXCEPTION 'accepted payload'; END IF;
 PERFORM manage_publish(repeat('a',64),'read-space','map','candidate',NULL,0,'rev');
 IF (SELECT status FROM studio_list_tasks(repeat('d',64),'read-space','map','mine')) IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'stale assignment'; END IF;
 IF (SELECT status FROM studio_list_tasks(repeat('b',64),'read-space','map','mine') WHERE task_id='t') IS DISTINCT FROM 'published' THEN RAISE EXCEPTION 'published state'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
\echo STUDIO_TASK_READ_OK
