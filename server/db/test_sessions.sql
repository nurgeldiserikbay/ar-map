\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO projects(id) VALUES('p');
INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('p','a',false,true),('p','kid',true,false);
DO $$
BEGIN
 BEGIN PERFORM issue_session('p','missing','x',repeat('a',64),900);RAISE EXCEPTION 'unknown actor';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM issue_session('p','a','s1',repeat('b',64),900);
 IF NOT EXISTS(SELECT 1 FROM sessions WHERE id='s1' AND adult_write_consent AND NOT child_mode AND revoked_at IS NULL) THEN RAISE EXCEPTION 'wrong policy';END IF;
 PERFORM issue_session('p','kid','sk',repeat('c',64),900);
 IF NOT EXISTS(SELECT 1 FROM sessions WHERE id='sk' AND child_mode AND NOT adult_write_consent) THEN RAISE EXCEPTION 'wrong child policy';END IF;
 FOR i IN 2..5 LOOP PERFORM issue_session('p','a','s'||i,lpad(i::text,64,'0'),900);END LOOP;
 BEGIN PERFORM issue_session('p','a','s6',repeat('d',64),900);RAISE EXCEPTION 'limit bypass';EXCEPTION WHEN SQLSTATE '54000' THEN NULL;END;
 PERFORM revoke_session(repeat('b',64));PERFORM revoke_session(repeat('b',64));
 PERFORM issue_session('p','a','s6',repeat('d',64),900);
 UPDATE project_actors SET adult_write_consent=false WHERE project_id='p' AND actor_id='a';
 IF EXISTS(SELECT 1 FROM sessions WHERE project_id='p' AND actor_id='a' AND revoked_at IS NULL) THEN RAISE EXCEPTION 'old session survived';END IF;
 PERFORM issue_session('p','a','s7',repeat('e',64),900);
 IF EXISTS(SELECT 1 FROM sessions WHERE id='s7' AND adult_write_consent) THEN RAISE EXCEPTION 'stale consent';END IF;
 DELETE FROM project_actors WHERE project_id='p' AND actor_id='a';
 IF EXISTS(SELECT 1 FROM sessions WHERE id='s7' AND revoked_at IS NULL) THEN RAISE EXCEPTION 'deleted actor survived';END IF;
END $$;
ROLLBACK;
