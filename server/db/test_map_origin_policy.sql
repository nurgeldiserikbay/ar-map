\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=pg_catalog,ar_map,pg_temp;
SET LOCAL ROLE ar_map_control;
SELECT ar_map.control_create_project('origin-test');
SELECT ar_map.control_set_actor('origin-test','owner',false,true,true);
SELECT ar_map.control_set_actor('origin-test','writer',false,true,true);
SELECT ar_map.control_require_map_origin('origin-test');
SELECT ar_map.control_require_map_origin('origin-test');
RESET ROLE;
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('origin-test','owner','origin-owner',repeat('a',64),900);
SELECT ar_map.issue_session('origin-test','writer','origin-writer',repeat('b',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.create_space(repeat('a',64),'origin-space','home');
SELECT ar_map.set_space_member(repeat('a',64),'origin-space','writer','contributor');
SELECT ar_map.create_empty_map(repeat('a',64),'origin-space','origin-map','origin-frame');
SELECT * FROM ar_map.ingest_candidate(repeat('b',64),'origin-space','origin-map','origin-frame',NULL,0,'device','key1','candidate1',convert_to('body1','UTF8'));
SELECT ar_map.manage_review(repeat('a',64),'origin-space','origin-map','candidate1',true);
DO $$ BEGIN
 BEGIN PERFORM ar_map.manage_publish(repeat('a',64),'origin-space','origin-map','candidate1',NULL,0,'rev1');RAISE EXCEPTION 'unverified published';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.record_map_origin('origin-test','writer','origin-space','origin-map','candidate1','origin-frame',0,repeat('a',64),'verifier','kid','receipt-1234567890',repeat('b',64),0);RAISE EXCEPTION 'api evidence access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_attestation;
DO $$ DECLARE expires bigint:=floor(extract(epoch FROM clock_timestamp()))::bigint+60; body_sha text:=encode(sha256(convert_to('body1','UTF8')),'hex');
BEGIN
 BEGIN PERFORM ar_map.record_map_origin('origin-test','writer','origin-space','origin-map','candidate1','origin-frame',0,repeat('a',64),'verifier','kid','receipt-1234567890',repeat('b',64),expires);RAISE EXCEPTION 'wrong digest accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF NOT ar_map.record_map_origin('origin-test','writer','origin-space','origin-map','candidate1','origin-frame',0,body_sha,'verifier','kid','receipt-1234567890',repeat('b',64),expires) THEN RAISE EXCEPTION 'receipt not recorded';END IF;
 IF ar_map.record_map_origin('origin-test','writer','origin-space','origin-map','candidate1','origin-frame',0,body_sha,'verifier','kid','receipt-1234567890',repeat('b',64),expires) THEN RAISE EXCEPTION 'replay inserted';END IF;
 BEGIN PERFORM ar_map.manage_publish(repeat('a',64),'origin-space','origin-map','candidate1',NULL,0,'rev1');RAISE EXCEPTION 'verifier publication access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_api;
SELECT ar_map.manage_publish(repeat('a',64),'origin-space','origin-map','candidate1',NULL,0,'rev1');
RESET ROLE;
DO $$ BEGIN IF (SELECT head_revision FROM maps WHERE space_id='origin-space' AND id='origin-map') IS DISTINCT FROM 'rev1' THEN RAISE EXCEPTION 'verified head missing';END IF;END $$;
ROLLBACK;
