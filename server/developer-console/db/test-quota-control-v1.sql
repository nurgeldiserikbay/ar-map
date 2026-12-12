\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('quota-console-a');
SELECT ar_map.control_create_project('quota-console-b');
SELECT ar_map.control_set_actor('quota-console-a','quota-owner',false,true,true);
DO $$ DECLARE r record;
BEGIN
 SELECT * INTO r FROM ar_map.console_set_project_quota('quota-console-a','project_spaces',100,1);
 IF r.used<>0 OR r.max_units<>1 OR NOT r.changed THEN RAISE EXCEPTION 'bad initial quota';END IF;
 SELECT * INTO r FROM ar_map.console_set_project_quota('quota-console-a','project_spaces',1,1);
 IF r.changed THEN RAISE EXCEPTION 'duplicate audit';END IF;
 BEGIN PERFORM ar_map.console_set_project_quota('quota-console-a','project_spaces',100,2);RAISE EXCEPTION 'stale accepted';EXCEPTION WHEN serialization_failure THEN NULL;END;
 BEGIN PERFORM ar_map.console_set_project_quota('quota-console-a','project_spaces',1,101);RAISE EXCEPTION 'unsafe limit';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM ar_map.console_set_project_quota('quota-console-a','space_maps',1,0);RAISE EXCEPTION 'wrong scope';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 IF (SELECT count(*) FROM ar_map.console_quota_history('quota-console-a',NULL,20))<>1 OR (SELECT count(*) FROM ar_map.console_quota_history('quota-console-b',NULL,20))<>0 THEN RAISE EXCEPTION 'audit mismatch';END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('quota-console-a','quota-owner','quota-console-session',repeat('e',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.create_space(repeat('e',64),'quota-console-space','home');
DO $$ BEGIN
 BEGIN PERFORM ar_map.create_space(repeat('e',64),'quota-console-over','home');RAISE EXCEPTION 'over limit accepted';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 BEGIN PERFORM ar_map.console_set_project_quota('quota-console-a','project_spaces',1,2);RAISE EXCEPTION 'runtime admin access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.console_quota_history('quota-console-a',NULL,20);RAISE EXCEPTION 'runtime audit access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_control;
DO $$ DECLARE r record;
BEGIN
 SELECT * INTO r FROM ar_map.console_set_project_quota('quota-console-a','project_spaces',1,0);
 IF r.used<>1 OR r.max_units<>0 THEN RAISE EXCEPTION 'used rewritten';END IF;
 IF (SELECT count(*) FROM ar_map.console_quota_history('quota-console-a',NULL,20))<>2 THEN RAISE EXCEPTION 'audit lost';END IF;
 PERFORM ar_map.control_revoke_project('quota-console-a');
 BEGIN PERFORM ar_map.console_set_project_quota('quota-console-a','project_spaces',0,1);RAISE EXCEPTION 'revoked accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
ROLLBACK;
