\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO projects(id) VALUES('p'),('q');
INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('p','o',false,true),('p','a',false,true),('p','kid',true,false),('q','x',false,true);
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','o','so',repeat('a',64),900);
SELECT ar_map.issue_session('p','a','sa',repeat('b',64),900);
SELECT ar_map.issue_session('p','kid','sk',repeat('c',64),900);
SELECT ar_map.issue_session('q','x','sx',repeat('d',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$
BEGIN
 PERFORM ar_map.create_space(repeat('a',64),'s','home');
 BEGIN PERFORM ar_map.create_space(repeat('c',64),'child','home');RAISE EXCEPTION 'child created space';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.create_space(repeat('a',64),'street','street');RAISE EXCEPTION 'street created';EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 BEGIN PERFORM ar_map.set_space_member(repeat('a',64),'s','x','reader');RAISE EXCEPTION 'foreign actor';EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 BEGIN PERFORM ar_map.set_space_member(repeat('a',64),'s','a','owner');RAISE EXCEPTION 'owner escalation';EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 PERFORM ar_map.set_space_member(repeat('a',64),'s','a','contributor');
 PERFORM ar_map.create_empty_map(repeat('a',64),'s','m','f');
 BEGIN PERFORM ar_map.create_empty_map(repeat('b',64),'s','bad','f');RAISE EXCEPTION 'contributor created map';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.revoke_space(repeat('d',64),'s');RAISE EXCEPTION 'foreign revoke';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM ar_map.ingest_candidate(repeat('b',64),'s','m','f',NULL,0,'device','k','c1',convert_to('{}','UTF8'));
 PERFORM ar_map.remove_space_member(repeat('a',64),'s','a');
 BEGIN PERFORM ar_map.ingest_candidate(repeat('b',64),'s','m','f',NULL,0,'device','k','c2',convert_to('{}','UTF8'));RAISE EXCEPTION 'removed member retry';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM ar_map.revoke_space(repeat('a',64),'s');
 BEGIN PERFORM ar_map.create_empty_map(repeat('a',64),'s','bad','f');RAISE EXCEPTION 'revoked space';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM space_admin_events WHERE space_id='s')<>5 THEN RAISE EXCEPTION 'audit missing';END IF;END $$;
ROLLBACK;
