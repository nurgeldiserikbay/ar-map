\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO projects(id) VALUES('p');
INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('p','o',false,true),('p','a',false,true),('p','kid',true,false);
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','o','o',repeat('a',64),900);
SELECT ar_map.issue_session('p','a','a',repeat('b',64),900);
SELECT ar_map.issue_session('p','kid','kid',repeat('c',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$
DECLARE r record;
BEGIN
 PERFORM ar_map.create_space(repeat('a',64),'s','home');
 PERFORM ar_map.set_space_member(repeat('a',64),'s','a','contributor');
 PERFORM ar_map.create_empty_map(repeat('a',64),'s','m','f');
 PERFORM ar_map.ingest_candidate(repeat('b',64),'s','m','f',NULL,0,'device','k','c1',convert_to('{}','UTF8'));
 IF EXISTS(SELECT 1 FROM ar_map.published_blob_metadata(repeat('a',64),'s','m')) THEN RAISE EXCEPTION 'unpublished metadata';END IF;
 PERFORM ar_map.manage_review(repeat('a',64),'s','m','c1',true);
 PERFORM ar_map.manage_publish(repeat('a',64),'s','m','c1',NULL,0,'r1');
 SELECT * INTO r FROM ar_map.published_blob_metadata(repeat('b',64),'s','m');
 IF NOT FOUND OR r.revision_id<>'r1' OR r.generation<>1 OR r.bytes<>2 OR r.digest<>encode(sha256(convert_to('{}','UTF8')),'hex') THEN RAISE EXCEPTION 'bad metadata';END IF;
 BEGIN PERFORM ar_map.published_blob_metadata(repeat('c',64),'s','m');RAISE EXCEPTION 'child leak';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM ar_map.remove_space_member(repeat('a',64),'s','a');
 BEGIN PERFORM ar_map.published_blob_metadata(repeat('b',64),'s','m');RAISE EXCEPTION 'revoked member leak';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
ROLLBACK;
