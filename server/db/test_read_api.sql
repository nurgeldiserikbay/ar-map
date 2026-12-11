\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO spaces(id,scope) VALUES('s','home'),('other','home');
INSERT INTO space_members VALUES('s','a','contributor'),('s','owner','owner'),('other','a','contributor');
INSERT INTO projects(id) VALUES('p');
INSERT INTO project_spaces VALUES('p','s');
INSERT INTO maps(space_id,id,frame_id) VALUES('s','m','f'),('other','m','f');
INSERT INTO sessions(id,project_id,actor_id,token_digest,expires_at,adult_write_consent,child_mode)
VALUES('ok','p','a',repeat('a',64),clock_timestamp()+interval '1 hour',true,false),
('kid','p','a',repeat('b',64),clock_timestamp()+interval '1 hour',true,true);
DO $$
DECLARE r record;
BEGIN
 PERFORM ingest_candidate(repeat('a',64),'s','m','f',NULL,0,'device','key','c1',convert_to('{}','UTF8'));
 IF EXISTS(SELECT 1 FROM read_published_map(repeat('a',64),'s','m')) THEN RAISE EXCEPTION 'quarantine leak';END IF;
 PERFORM review_candidate('s','m','c1','owner',true);
 PERFORM publish_candidate('s','m','c1','owner',NULL,0,'r1');
 SELECT * INTO r FROM read_published_map(repeat('a',64),'s','m');
 IF NOT FOUND OR r.revision_id<>'r1' OR r.generation<>1 OR r.body<>convert_to('{}','UTF8') THEN RAISE EXCEPTION 'bad published read';END IF;
 BEGIN PERFORM read_published_map(repeat('b',64),'s','m');RAISE EXCEPTION 'child read bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM read_published_map(repeat('a',64),'other','m');RAISE EXCEPTION 'project read bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 UPDATE sessions SET revoked_at=clock_timestamp() WHERE id='ok';
 BEGIN PERFORM read_published_map(repeat('a',64),'s','m');RAISE EXCEPTION 'revoked read bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
ROLLBACK;
