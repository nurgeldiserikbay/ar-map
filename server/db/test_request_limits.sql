\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO projects(id) VALUES('p'),('q');
INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('p','a',false,true),('p','b',false,true),('p','kid',true,false),('q','a',false,true);
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','a','a1',repeat('a',64),900);
SELECT ar_map.issue_session('p','a','a2',repeat('b',64),900);
SELECT ar_map.issue_session('p','b','b1',repeat('c',64),900);
SELECT ar_map.issue_session('p','kid','k1',repeat('d',64),900);
SELECT ar_map.issue_session('q','a','q1',repeat('e',64),900);
RESET ROLE;
-- Future minute removes wall-clock boundary flakiness and tests fail-closed
-- behavior on backward clock movement.
INSERT INTO request_windows VALUES('p','a','upload',floor(extract(epoch FROM clock_timestamp())/60)::bigint+1,5);
SET LOCAL ROLE ar_map_api;
DO $$
BEGIN
 IF NOT ar_map.admit_request(repeat('a',64),'upload') THEN RAISE EXCEPTION 'final slot';END IF;
 IF ar_map.admit_request(repeat('b',64),'upload') THEN RAISE EXCEPTION 'token rotation bypass';END IF;
 IF NOT ar_map.admit_request(repeat('a',64),'read') OR NOT ar_map.admit_request(repeat('c',64),'upload') OR NOT ar_map.admit_request(repeat('e',64),'upload') THEN RAISE EXCEPTION 'isolation';END IF;
 BEGIN PERFORM ar_map.admit_request(repeat('d',64),'read');RAISE EXCEPTION 'child access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.admit_request(repeat('f',64),'read');RAISE EXCEPTION 'unknown token';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM 1 FROM ar_map.request_windows;RAISE EXCEPTION 'direct access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
UPDATE request_windows SET minute=0 WHERE project_id='p' AND actor_id='a' AND kind='upload';
SET LOCAL ROLE ar_map_api;
DO $$ BEGIN IF NOT ar_map.admit_request(repeat('b',64),'upload') THEN RAISE EXCEPTION 'window did not renew';END IF;END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT used FROM request_windows WHERE project_id='p' AND actor_id='a' AND kind='upload')<>1 OR EXISTS(SELECT 1 FROM request_windows WHERE actor_id='kid') THEN RAISE EXCEPTION 'counter mismatch';END IF;
END $$;
ROLLBACK;
