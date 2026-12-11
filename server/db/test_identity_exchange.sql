\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('p');
SELECT ar_map.control_set_actor('p','a',false,true,true);
RESET ROLE;
SET LOCAL ROLE ar_map_exchange;
DO $$
DECLARE expiry bigint:=floor(extract(epoch FROM clock_timestamp()))::bigint+30;
BEGIN
 PERFORM ar_map.exchange_assertion('p','a','assertion-0000001',expiry,'s1',repeat('a',64));
 BEGIN PERFORM ar_map.exchange_assertion('p','a','assertion-0000001',expiry,'s2',repeat('b',64));RAISE EXCEPTION 'replay';EXCEPTION WHEN unique_violation THEN NULL;END;
 BEGIN PERFORM ar_map.exchange_assertion('p','missing','assertion-0000002',expiry,'s2',repeat('b',64));RAISE EXCEPTION 'unknown actor';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.exchange_assertion('p','a','assertion-0000003',0,'s3',repeat('c',64));RAISE EXCEPTION 'expired';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.issue_session('p','a','s4',repeat('d',64),900);RAISE EXCEPTION 'direct issue';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.control_create_project('bad');RAISE EXCEPTION 'control escalation';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM 1 FROM ar_map.consumed_assertions;RAISE EXCEPTION 'direct access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$ BEGIN
 IF NOT ar_map.admit_request(repeat('a',64),'read') THEN RAISE EXCEPTION 'session unusable';END IF;
 BEGIN PERFORM ar_map.exchange_assertion('p','a','assertion-0000004',0,'s4',repeat('d',64));RAISE EXCEPTION 'api exchange';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM consumed_assertions)<>1 THEN RAISE EXCEPTION 'failed exchange consumed assertion';END IF;END $$;
ROLLBACK;
