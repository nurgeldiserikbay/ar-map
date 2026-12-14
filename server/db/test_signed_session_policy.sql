\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=pg_catalog,ar_map,pg_temp;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('signed-policy-test');
SELECT ar_map.control_set_actor('signed-policy-test','player',false,true,true);
RESET ROLE;
-- Legacy role must no longer have direct issuance, nor can exchange bypass its entry point.
SET LOCAL ROLE ar_map_identity;
DO $$ BEGIN
 BEGIN PERFORM ar_map.issue_session('signed-policy-test','player','legacy',repeat('1',64),900);
 RAISE EXCEPTION 'legacy issue accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_exchange;
DO $$ DECLARE expiry bigint:=floor(extract(epoch FROM clock_timestamp()))::bigint+30;
BEGIN
 BEGIN PERFORM ar_map.issue_session('signed-policy-test','player','direct',repeat('2',64),900);
 RAISE EXCEPTION 'exchange direct issue accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM ar_map.exchange_assertion('signed-policy-test','player','signed-policy-jti-1',expiry,'signed-session',repeat('3',64));
 BEGIN PERFORM ar_map.exchange_assertion('signed-policy-test','player','signed-policy-jti-1',expiry,'replay',repeat('4',64));
 RAISE EXCEPTION 'replay accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$ BEGIN
 IF NOT ar_map.admit_request(repeat('3',64),'read') THEN RAISE EXCEPTION 'signed session unusable'; END IF;
 BEGIN PERFORM ar_map.issue_session('signed-policy-test','player','api-direct',repeat('5',64),900);
 RAISE EXCEPTION 'api direct issue accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM ar_map.sessions WHERE project_id='signed-policy-test')<>1 THEN RAISE EXCEPTION 'unexpected session'; END IF;
END $$;
ROLLBACK;
