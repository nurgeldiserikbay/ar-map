\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('p');
SELECT ar_map.control_set_actor('p','o',false,true,true);
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','o','so',repeat('a',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.create_space(repeat('a',64),'s','home');
SELECT ar_map.create_empty_map(repeat('a',64),'s','m','f');
DO $$ BEGIN
 IF ar_map.runtime_schema_version()<>19 THEN RAISE EXCEPTION 'version';END IF;
 BEGIN PERFORM ar_map.recovery_enter();RAISE EXCEPTION 'api recovery';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SELECT ar_map.recovery_enter();
DO $$
DECLARE ledger jsonb; digest text;
BEGIN
 ledger:=jsonb_build_object('schema',1,'capturedAt',clock_timestamp(),'spaces',jsonb_build_array(
 jsonb_build_object('id','s','scope','home','revokedAt',clock_timestamp()-interval '1 second','erased',true),
 jsonb_build_object('id','absent','scope','home','revokedAt',clock_timestamp()-interval '1 second','erased',true)));
 IF ar_map.runtime_schema_version()<>0 THEN RAISE EXCEPTION 'not held';END IF;
 BEGIN PERFORM ar_map.recovery_replay(ledger,false);RAISE EXCEPTION 'unverified replay';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 IF EXISTS(SELECT 1 FROM spaces WHERE id='s' AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'partial replay';END IF;
 IF ar_map.recovery_replay(ledger,true)<>2 THEN RAISE EXCEPTION 'bad count';END IF;
 IF ar_map.recovery_replay(ledger,true)<>2 THEN RAISE EXCEPTION 'retry';END IF;
 IF EXISTS(SELECT 1 FROM maps WHERE space_id='s') OR (SELECT count(*) FROM erased_spaces WHERE space_id IN('s','absent'))<>2 THEN RAISE EXCEPTION 'resurrected space';END IF;
 IF EXISTS(SELECT 1 FROM sessions WHERE id='so' AND revoked_at IS NULL) THEN RAISE EXCEPTION 'session revived';END IF;
 SELECT ledger_digest INTO digest FROM recovery_state;
 BEGIN PERFORM ar_map.recovery_release(digest,false);RAISE EXCEPTION 'unreviewed release';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 PERFORM ar_map.recovery_release(digest,true);
 IF ar_map.runtime_schema_version()<>19 THEN RAISE EXCEPTION 'release failed';END IF;
END $$;
ROLLBACK;
