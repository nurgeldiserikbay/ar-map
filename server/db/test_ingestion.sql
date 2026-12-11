\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO spaces(id,scope) VALUES('s','home'),('other','home');
INSERT INTO space_members VALUES('s','a','contributor'),('other','a','contributor');
INSERT INTO projects(id) VALUES('p');
INSERT INTO project_spaces VALUES('p','s');
INSERT INTO maps(space_id,id,frame_id) VALUES('s','m','f'),('other','m','f');
INSERT INTO sessions(id,project_id,actor_id,token_digest,expires_at,adult_write_consent,child_mode)
VALUES('ok','p','a',repeat('a',64),clock_timestamp()+interval '1 hour',true,false),
('kid','p','a',repeat('b',64),clock_timestamp()+interval '1 hour',true,true),
('expired','p','a',repeat('c',64),clock_timestamp()-interval '1 hour',true,false);
DO $$
DECLARE r record;
BEGIN
 SELECT * INTO r FROM ingest_candidate(repeat('a',64),'s','m','f',NULL,0,'device','key','c1',convert_to('{}','UTF8'));
 IF r.candidate_id<>'c1' OR r.replayed THEN RAISE EXCEPTION 'first submission'; END IF;
 SELECT * INTO r FROM ingest_candidate(repeat('a',64),'s','m','f',NULL,0,'device','key','c2',convert_to('{}','UTF8'));
 IF r.candidate_id<>'c1' OR NOT r.replayed THEN RAISE EXCEPTION 'retry'; END IF;
 BEGIN PERFORM ingest_candidate(repeat('a',64),'s','m','f',NULL,0,'device','key','c2',convert_to('[]','UTF8'));RAISE EXCEPTION 'conflict bypass';EXCEPTION WHEN unique_violation THEN NULL;END;
 BEGIN PERFORM ingest_candidate(repeat('b',64),'s','m','f',NULL,0,'device','k2','c2',convert_to('{}','UTF8'));RAISE EXCEPTION 'child bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ingest_candidate(repeat('c',64),'s','m','f',NULL,0,'device','k2','c2',convert_to('{}','UTF8'));RAISE EXCEPTION 'expiry bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ingest_candidate(repeat('a',64),'other','m','f',NULL,0,'device','k2','c2',convert_to('{}','UTF8'));RAISE EXCEPTION 'project bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ingest_candidate(repeat('a',64),'s','m','f',NULL,1,'device','k2','c2',convert_to('{}','UTF8'));RAISE EXCEPTION 'stale bypass';EXCEPTION WHEN serialization_failure THEN NULL;END;
 IF (SELECT count(*) FROM candidate_payloads)<>1 OR (SELECT count(*) FROM candidates)<>1 THEN RAISE EXCEPTION 'duplicate storage';END IF;
 UPDATE sessions SET revoked_at=clock_timestamp() WHERE id='ok';
 BEGIN PERFORM ingest_candidate(repeat('a',64),'s','m','f',NULL,0,'device','key','c2',convert_to('{}','UTF8'));RAISE EXCEPTION 'revoked retry bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
ROLLBACK;
