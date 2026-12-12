\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('usage-a');
SELECT ar_map.control_create_project('usage-b');
SELECT ar_map.control_set_actor('usage-a','owner-a',false,true,true);
SELECT ar_map.control_set_actor('usage-b','owner-b',false,true,true);
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('usage-a','owner-a','usage-session-a',repeat('a',64),900);
SELECT ar_map.issue_session('usage-b','owner-b','usage-session-b',repeat('b',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.create_space(repeat('a',64),'usage-space','home');
SELECT ar_map.admit_request(repeat('a',64),'read');
SELECT ar_map.admit_request(repeat('a',64),'read');
SELECT ar_map.admit_request(repeat('a',64),'write');
SELECT ar_map.admit_request(repeat('b',64),'upload');
DO $$ BEGIN
 BEGIN PERFORM ar_map.console_project_usage('usage-a');RAISE EXCEPTION 'runtime usage access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
-- Make the fixture deterministic at minute boundary; verify previous windows excluded.
UPDATE ar_map.request_windows SET minute=floor(extract(epoch FROM statement_timestamp())/60)::bigint WHERE project_id IN ('usage-a','usage-b');
INSERT INTO ar_map.request_windows(project_id,actor_id,kind,minute,used)
VALUES('usage-a','owner-a','upload',floor(extract(epoch FROM statement_timestamp())/60)::bigint-1,6);
DO $$ DECLARE a record; b record;
BEGIN
 UPDATE ar_map.request_windows SET minute=floor(extract(epoch FROM statement_timestamp())/60)::bigint WHERE project_id IN ('usage-a','usage-b') AND kind<>'upload';
 UPDATE ar_map.request_windows SET minute=floor(extract(epoch FROM statement_timestamp())/60)::bigint WHERE project_id='usage-b';
 UPDATE ar_map.request_windows SET minute=floor(extract(epoch FROM statement_timestamp())/60)::bigint-1 WHERE project_id='usage-a' AND kind='upload';
 SET LOCAL ROLE ar_map_control;
 SELECT * INTO a FROM ar_map.console_project_usage('usage-a');
 SELECT * INTO b FROM ar_map.console_project_usage('usage-b');
 IF a.read_count<>2 OR a.write_count<>1 OR a.upload_count<>0 OR b.read_count<>0 OR b.upload_count<>1 THEN RAISE EXCEPTION 'wrong usage or cross-project leak';END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(a.quotas) q WHERE q->>'kind'='project_spaces' AND q->>'used'='1' AND q->>'limit'='100') THEN RAISE EXCEPTION 'quota unavailable';END IF;
 BEGIN PERFORM ar_map.console_project_usage('missing');RAISE EXCEPTION 'missing project accepted';EXCEPTION WHEN no_data_found THEN NULL;END;
END $$;
ROLLBACK;
