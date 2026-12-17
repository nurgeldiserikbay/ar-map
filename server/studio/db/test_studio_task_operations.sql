\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('studio-ops');
SELECT ar_map.control_set_actor('studio-ops','owner',false,true,true);
SELECT ar_map.control_set_actor('studio-ops','worker',false,true,true);
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('studio-ops','owner','ops-owner',repeat('a',64),900);
SELECT ar_map.issue_session('studio-ops','worker','ops-worker',repeat('b',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.create_space(repeat('a',64),'ops-space','home');
SELECT ar_map.create_empty_map(repeat('a',64),'ops-space','map','frame');
SELECT ar_map.set_space_member(repeat('a',64),'ops-space','worker','contributor');
DO $$ BEGIN
 BEGIN PERFORM ar_map.studio_assign(repeat('a',64),'ops-space','map','t','worker','frame',NULL,0); RAISE EXCEPTION 'runtime grant premature'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_owner;
DO $$
DECLARE m jsonb; b bytea:=convert_to('{}','UTF8'); r record;
BEGIN
 BEGIN PERFORM studio_assign(repeat('b',64),'ops-space','map','t','worker','frame',NULL,0); RAISE EXCEPTION 'worker assigned'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM studio_assign(repeat('a',64),'ops-space','map','t','worker','frame',NULL,0);
 PERFORM studio_assign(repeat('a',64),'ops-space','map','cancelled','worker','frame',NULL,0);
 IF NOT studio_cancel(repeat('a',64),'ops-space','map','cancelled') OR studio_cancel(repeat('a',64),'ops-space','map','cancelled') THEN RAISE EXCEPTION 'cancel replay'; END IF;
 m:=jsonb_build_object('taskId','t','captureId','capture','spaceId','ops-space','mapId','map','frameId','frame','baseRevision',NULL,'generation',0,'mapSha256',encode(sha256(b),'hex'));
 BEGIN PERFORM studio_submit(repeat('a',64),'ops-space','map','t','capture',repeat('c',64),m,'candidate',b); RAISE EXCEPTION 'wrong worker'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 SELECT * INTO r FROM studio_submit(repeat('b',64),'ops-space','map','t','capture',repeat('c',64),m,'candidate',b);
 IF r.replayed OR r.candidate_id<>'candidate' THEN RAISE EXCEPTION 'first submit'; END IF;
 SELECT * INTO r FROM studio_submit(repeat('b',64),'ops-space','map','t','capture',repeat('c',64),m,'candidate2',b);
 IF NOT r.replayed OR r.candidate_id<>'candidate' THEN RAISE EXCEPTION 'retry'; END IF;
 BEGIN PERFORM studio_submit(repeat('b',64),'ops-space','map','t','capture',repeat('d',64),m,'candidate2',b); RAISE EXCEPTION 'changed digest'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM studio_cancel(repeat('a',64),'ops-space','map','t'); RAISE EXCEPTION 'cancel after submit'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM studio_submit(repeat('b',64),'ops-space','map','cancelled','capture',repeat('c',64),jsonb_set(m,'{taskId}','"cancelled"'),'candidate2',b); RAISE EXCEPTION 'cancelled submit'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF (SELECT count(*) FROM candidates WHERE space_id='ops-space' AND state='quarantined')<>1 OR (SELECT count(*) FROM studio_receipts WHERE space_id='ops-space')<>1 THEN RAISE EXCEPTION 'duplicate writes'; END IF;
END $$;
ROLLBACK;
\echo STUDIO_TASK_OPERATIONS_OK
