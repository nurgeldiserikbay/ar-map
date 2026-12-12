\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('console-a');
SELECT ar_map.control_create_project('console-b');
SELECT ar_map.control_set_actor('console-a','console-owner',false,true,true);
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('console-a','console-owner','console-session',repeat('d',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.create_space(repeat('d',64),'console-space','home');
DO $$ BEGIN
 BEGIN PERFORM ar_map.console_projects(NULL,10);RAISE EXCEPTION 'api read';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.console_project_activity('console-a',NULL,10);RAISE EXCEPTION 'api audit';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_control;
DO $$ DECLARE r record; a record;
BEGIN
 SELECT * INTO r FROM ar_map.console_projects(NULL,1);
 IF r.project_id<>'console-a' OR r.spaces<>1 OR r.lifetime_slots<>1 OR r.slot_limit<>100 OR r.revoked THEN RAISE EXCEPTION 'wrong overview';END IF;
 SELECT * INTO r FROM ar_map.console_projects('console-a',1);
 IF r.project_id<>'console-b' OR r.spaces<>0 THEN RAISE EXCEPTION 'wrong page';END IF;
 SELECT * INTO a FROM ar_map.console_project_activity('console-a',NULL,1);
 IF a.action<>'actor_create' THEN RAISE EXCEPTION 'wrong activity';END IF;
 IF (SELECT action FROM ar_map.console_project_activity('console-a',a.event_id,1))<>'project_create' THEN RAISE EXCEPTION 'wrong cursor';END IF;
 BEGIN PERFORM ar_map.console_projects(NULL,52);RAISE EXCEPTION 'limit accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM ar_map.control_revoke_project('console-b');
 IF NOT (SELECT revoked FROM ar_map.console_projects('console-a',1)) THEN RAISE EXCEPTION 'revocation not visible';END IF;
END $$;
RESET ROLE;
ROLLBACK;
