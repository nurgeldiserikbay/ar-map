\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
SELECT control_create_project('studio-dir');
SELECT control_create_project('studio-dir-other');
SELECT control_set_actor('studio-dir','owner',false,true,true);
SELECT control_set_actor('studio-dir','worker',false,true,true);
SELECT control_set_actor('studio-dir','reader',false,true,true);
SELECT control_set_actor('studio-dir','no-consent',false,false,true);
SELECT control_set_actor('studio-dir-other','outsider',false,true,true);
SELECT issue_session('studio-dir','owner','dir-owner',repeat('a',64),900);
SELECT issue_session('studio-dir','worker','dir-worker',repeat('b',64),900);
SELECT issue_session('studio-dir-other','outsider','dir-out',repeat('c',64),900);
SELECT create_space(repeat('a',64),'dir-space','home');
SELECT create_empty_map(repeat('a',64),'dir-space','map','frame');
SELECT create_empty_map(repeat('a',64),'dir-space','other-map','frame2');
SELECT set_space_member(repeat('a',64),'dir-space','worker','contributor');
SELECT set_space_member(repeat('a',64),'dir-space','reader','reader');
SELECT set_space_member(repeat('a',64),'dir-space','no-consent','contributor');
SELECT studio_assign(repeat('a',64),'dir-space','map','task','worker','frame',NULL,0);
SELECT studio_assign(repeat('a',64),'dir-space','other-map','other-task','worker','frame2',NULL,0);
SET LOCAL ROLE ar_map_api;
DO $$ BEGIN
 BEGIN PERFORM studio_owner_directory(repeat('a',64),'dir-space','map',NULL); RAISE EXCEPTION 'premature directory grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
GRANT EXECUTE ON FUNCTION studio_owner_directory(text,text,text,text) TO ar_map_api;
SET LOCAL ROLE ar_map_api;
DO $$
DECLARE d jsonb;
BEGIN
 d:=studio_owner_directory(repeat('a',64),'dir-space','map',NULL);
 IF d->'staff' IS DISTINCT FROM '[{"actorId":"owner","role":"owner"},{"actorId":"worker","role":"contributor"}]'::jsonb THEN RAISE EXCEPTION 'wrong staff scope: %',d; END IF;
 IF d->'tasks' IS DISTINCT FROM '[{"taskId":"task","assigneeId":"worker","frameId":"frame","baseRevision":null,"generation":0,"candidateId":null,"status":"assigned"}]'::jsonb THEN RAISE EXCEPTION 'wrong task scope: %',d; END IF;
 IF d->>'frameId'<>'frame' OR d->>'generation'<>'0' OR d->'next'<>'null'::jsonb THEN RAISE EXCEPTION 'wrong map context'; END IF;
 d:=studio_owner_directory(repeat('a',64),'dir-space','map','owner');
 IF jsonb_array_length(d->'staff')<>1 OR d->'staff'->0->>'actorId'<>'worker' THEN RAISE EXCEPTION 'wrong page'; END IF;
 BEGIN PERFORM studio_owner_directory(repeat('b',64),'dir-space','map',NULL); RAISE EXCEPTION 'worker read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_owner_directory(repeat('c',64),'dir-space','map',NULL); RAISE EXCEPTION 'foreign read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
\echo STUDIO_OWNER_DIRECTORY_OK
