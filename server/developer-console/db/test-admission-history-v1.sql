\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('hist-a');
SELECT ar_map.control_create_project('hist-b');
SELECT ar_map.control_set_actor('hist-a','hist-owner-a',false,true,true);
SELECT ar_map.control_set_actor('hist-b','hist-owner-b',false,true,true);
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('hist-a','hist-owner-a','hist-session-a',repeat('a',64),900);
SELECT ar_map.issue_session('hist-b','hist-owner-b','hist-session-b',repeat('b',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.admit_request(repeat('a',64),'read');
SELECT ar_map.admit_request(repeat('a',64),'read');
SELECT ar_map.admit_request(repeat('a',64),'write');
SELECT ar_map.admit_request(repeat('b',64),'upload');
DO $$ BEGIN
 BEGIN PERFORM ar_map.console_admission_history('hist-a',24);RAISE EXCEPTION 'runtime history access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.console_prune_admission_history(10);RAISE EXCEPTION 'runtime prune access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 -- A rolled-back admission must not count.
 PERFORM ar_map.admit_request(repeat('a',64),'upload');
 BEGIN PERFORM ar_map.admit_request(repeat('a',64),'upload');RAISE EXCEPTION 'rollback fixture' USING ERRCODE='P0001';EXCEPTION WHEN raise_exception THEN NULL;END;
END $$;
RESET ROLE;
-- Old aggregates must be invisible and physically prunable.
INSERT INTO ar_map.console_admission_hours
SELECT 'hist-a',7,((h-252)%168)::smallint,h-252,999,999,999
FROM (SELECT floor(extract(epoch FROM clock_timestamp())/3600)::bigint h) t;
SET LOCAL ROLE ar_map_control;
DO $$ DECLARE a jsonb;b jsonb;
BEGIN
 a:=ar_map.console_admission_history('hist-a',168);
 b:=ar_map.console_admission_history('hist-b',168);
 IF (SELECT sum((x->>'read')::bigint) FROM jsonb_array_elements(a->'items') x) IS DISTINCT FROM 2 OR
 (SELECT sum((x->>'write')::bigint) FROM jsonb_array_elements(a->'items') x) IS DISTINCT FROM 1 OR
 (SELECT sum((x->>'upload')::bigint) FROM jsonb_array_elements(a->'items') x) IS DISTINCT FROM 1 OR
 (SELECT sum((x->>'upload')::bigint) FROM jsonb_array_elements(b->'items') x) IS DISTINCT FROM 1 OR
 (SELECT sum((x->>'read')::bigint) FROM jsonb_array_elements(b->'items') x) IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'bad admission counts';END IF;
 IF ar_map.console_prune_admission_history(1)<>1 THEN RAISE EXCEPTION 'prune failed';END IF;
 BEGIN PERFORM ar_map.console_admission_history('hist-a',169);RAISE EXCEPTION 'range accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
END $$;
ROLLBACK;
