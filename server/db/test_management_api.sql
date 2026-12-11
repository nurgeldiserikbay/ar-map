\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO spaces(id,scope) VALUES('s','home'),('other','home');
INSERT INTO space_members VALUES('s','a','contributor'),('s','o','owner'),('s','r','reviewer'),('other','o','owner');
INSERT INTO projects(id) VALUES('p');
INSERT INTO project_spaces VALUES('p','s');
INSERT INTO maps(space_id,id,frame_id) VALUES('s','m','f'),('other','m','f');
INSERT INTO sessions(id,project_id,actor_id,token_digest,expires_at,adult_write_consent,child_mode)
VALUES('a','p','a',repeat('a',64),clock_timestamp()+interval '1 hour',true,false),
('o','p','o',repeat('b',64),clock_timestamp()+interval '1 hour',true,false),
('r','p','r',repeat('c',64),clock_timestamp()+interval '1 hour',true,false),
('kid','p','o',repeat('d',64),clock_timestamp()+interval '1 hour',true,true),
('no-consent','p','o',repeat('e',64),clock_timestamp()+interval '1 hour',false,false);
DO $$
BEGIN
 PERFORM ingest_candidate(repeat('a',64),'s','m','f',NULL,0,'device','k1','c1',convert_to('{}','UTF8'));
 BEGIN PERFORM manage_review(repeat('a',64),'s','m','c1',true);RAISE EXCEPTION 'contributor review';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM manage_review(repeat('d',64),'s','m','c1',true);RAISE EXCEPTION 'child review';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM manage_review(repeat('e',64),'s','m','c1',true);RAISE EXCEPTION 'consent bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM manage_review(repeat('b',64),'other','m','c1',true);RAISE EXCEPTION 'project bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM manage_review(repeat('c',64),'s','m','c1',true);
 UPDATE candidate_payloads SET body=convert_to('[]','UTF8') WHERE candidate_id='c1';
 BEGIN PERFORM manage_publish(repeat('b',64),'s','m','c1',NULL,0,'r1');RAISE EXCEPTION 'corruption bypass';EXCEPTION WHEN SQLSTATE '22023' THEN NULL;END;
 UPDATE candidate_payloads SET body=convert_to('{}','UTF8') WHERE candidate_id='c1';
 IF manage_publish(repeat('b',64),'s','m','c1',NULL,0,'r1')<>1 THEN RAISE EXCEPTION 'publish';END IF;
 PERFORM ingest_candidate(repeat('a',64),'s','m','f','r1',1,'device','k2','c2',convert_to('{}','UTF8'));
 PERFORM manage_review(repeat('c',64),'s','m','c2',true);
 IF manage_publish(repeat('b',64),'s','m','c2','r1',1,'r2')<>2 THEN RAISE EXCEPTION 'publish 2';END IF;
 BEGIN PERFORM manage_rollback(repeat('c',64),'s','m','r2',2,'r1');RAISE EXCEPTION 'reviewer rollback';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF manage_rollback(repeat('b',64),'s','m','r2',2,'r1')<>3 THEN RAISE EXCEPTION 'rollback';END IF;
 UPDATE sessions SET revoked_at=clock_timestamp() WHERE id='o';
 BEGIN PERFORM manage_rollback(repeat('b',64),'s','m','r1',3,'r2');RAISE EXCEPTION 'revoked bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
ROLLBACK;
