\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
SET LOCAL ROLE ar_map_control;
DO $$ BEGIN
 PERFORM ar_map.control_create_project('p');
 PERFORM ar_map.control_set_actor('p','a',false,true,true);
 PERFORM ar_map.control_set_actor('p','b',false,true,true);
 BEGIN PERFORM ar_map.control_set_actor('p','kid',true,true,true);RAISE EXCEPTION 'invalid consent';EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 BEGIN PERFORM ar_map.issue_session('p','a','bad',repeat('f',64),900);RAISE EXCEPTION 'control minted session';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM 1 FROM ar_map.sessions;RAISE EXCEPTION 'control table access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','a','sa',repeat('a',64),900);
SELECT ar_map.issue_session('p','b','sb',repeat('b',64),900);
DO $$ BEGIN
 BEGIN PERFORM ar_map.control_create_project('bad');RAISE EXCEPTION 'identity creates project';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.create_space(repeat('a',64),'s','home');
DO $$ BEGIN
 BEGIN PERFORM ar_map.control_set_actor('p','a',false,true,false);RAISE EXCEPTION 'api policy change';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_set_actor('p','a',false,false,false);
SELECT ar_map.control_revoke_actor('p','a');
SELECT ar_map.control_revoke_actor('p','a');
DO $$ BEGIN
 BEGIN PERFORM ar_map.control_set_actor('p','a',false,true,false);RAISE EXCEPTION 'resurrected actor';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
SELECT ar_map.control_revoke_project('p');
SELECT ar_map.control_revoke_project('p');
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$ BEGIN
 BEGIN PERFORM ar_map.admit_request(repeat('a',64),'read');RAISE EXCEPTION 'revoked actor';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.admit_request(repeat('b',64),'read');RAISE EXCEPTION 'revoked project';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
DO $$ BEGIN
 BEGIN PERFORM ar_map.issue_session('p','b','new',repeat('c',64),900);RAISE EXCEPTION 'revoked project issued session';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM control_events WHERE project_id='p')<>6 THEN RAISE EXCEPTION 'audit count';END IF;
 IF EXISTS(SELECT 1 FROM sessions WHERE project_id='p' AND actor_id='a' AND revoked_at IS NULL) THEN RAISE EXCEPTION 'actor sessions not revoked';END IF;
END $$;
ROLLBACK;
