\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO spaces(id,scope) VALUES('s','home');
INSERT INTO space_members VALUES('s','a','contributor'),('s','o','owner');
INSERT INTO projects(id) VALUES('p');
INSERT INTO project_spaces VALUES('p','s');
INSERT INTO maps(space_id,id,frame_id) VALUES('s','m','f');
INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('p','a',false,true),('p','o',false,true);
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','a','s1',repeat('a',64),900);
SELECT ar_map.issue_session('p','o','s2',repeat('b',64),900);
DO $$
BEGIN
 BEGIN PERFORM ar_map.read_published_map(repeat('a',64),'s','m'); RAISE EXCEPTION 'identity read bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM ar_map.sessions; RAISE EXCEPTION 'identity direct read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE ar_map_api;
-- A temporary relation with the same name must not shadow trusted tables.
CREATE TEMP TABLE sessions(token_digest text,actor_id text);
INSERT INTO sessions VALUES(repeat('c',64),'o');
DO $$
BEGIN
 BEGIN PERFORM 1 FROM ar_map.sessions; RAISE EXCEPTION 'API direct read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE ar_map.maps SET generation=99; RAISE EXCEPTION 'API direct write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM ar_map.issue_session('p','o','bad',repeat('d',64),900); RAISE EXCEPTION 'API mint token'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM ar_map.review_candidate('s','m','c','o',true); RAISE EXCEPTION 'API bypass session'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM ar_map.ingest_candidate(repeat('c',64),'s','m','f',NULL,0,'device','k','bad',convert_to('{}','UTF8')); RAISE EXCEPTION 'temp shadow'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM ar_map.ingest_candidate(repeat('a',64),'s','m','f',NULL,0,'device','k','c1',convert_to('{}','UTF8'));
 PERFORM ar_map.manage_review(repeat('b',64),'s','m','c1',true);
 IF ar_map.manage_publish(repeat('b',64),'s','m','c1',NULL,0,'r1')<>1 THEN RAISE EXCEPTION 'publish failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM ar_map.read_published_map(repeat('a',64),'s','m')) THEN RAISE EXCEPTION 'read failed'; END IF;
 PERFORM ar_map.create_anchor(repeat('a',64),'s','m','f','r1',1,ARRAY[1.,2.,3.]::double precision[],ARRAY[0.,0.,0.,1.]::double precision[],'ak','a1');
 IF NOT EXISTS(SELECT 1 FROM ar_map.resolve_anchor(repeat('a',64),'s','m','a1')) THEN RAISE EXCEPTION 'anchor failed'; END IF;
 PERFORM ar_map.revoke_session(repeat('a',64));
 BEGIN PERFORM ar_map.read_published_map(repeat('a',64),'s','m'); RAISE EXCEPTION 'revocation bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
