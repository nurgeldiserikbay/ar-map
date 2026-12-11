\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO spaces(id,scope) VALUES ('s','home'),('other','home');
INSERT INTO space_members VALUES ('s','writer','contributor'),('s','owner','owner'),('s','reader','reader'),('s','reviewer','reviewer'),('other','outsider','owner');
INSERT INTO maps(space_id,id,frame_id) VALUES ('s','m','f'),('other','m','f');
INSERT INTO candidates(space_id,map_id,id,submitter,base_revision,base_generation,frame_id,digest,bytes,object_key,producer)
 VALUES ('s','m','c1','writer',NULL,0,'f',repeat('a',64),100,'private/c1','device'),
 ('s','m','synthetic','writer',NULL,0,'f',repeat('b',64),100,'private/synthetic','synthetic'),
 ('s','m','self','reviewer',NULL,0,'f',repeat('c',64),100,'private/self','device');
DO $$
BEGIN
 BEGIN PERFORM publish_candidate('s','m','c1','owner',NULL,0,'r1'); RAISE EXCEPTION 'quarantine bypass'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 BEGIN PERFORM review_candidate('s','m','c1','outsider',true); RAISE EXCEPTION 'cross space'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM review_candidate('s','m','c1','reader',true); RAISE EXCEPTION 'reader review'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM review_candidate('s','m','self','reviewer',true); RAISE EXCEPTION 'self review'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 BEGIN PERFORM review_candidate('s','m','synthetic','owner',true); RAISE EXCEPTION 'synthetic accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 PERFORM review_candidate('s','m','c1','reviewer',true);
 IF publish_candidate('s','m','c1','owner',NULL,0,'r1')<>1 THEN RAISE EXCEPTION 'generation'; END IF;
 BEGIN PERFORM publish_candidate('s','m','c1','owner',NULL,0,'r2'); RAISE EXCEPTION 'stale accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
INSERT INTO candidates(space_id,map_id,id,submitter,base_revision,base_generation,frame_id,digest,bytes,object_key,producer)
 VALUES ('s','m','c2','writer','r1',1,'f',repeat('d',64),100,'private/c2','device'),
 ('s','m','c3','writer','r1',1,'f',repeat('e',64),100,'private/c3','device');
DO $$
BEGIN
 PERFORM review_candidate('s','m','c2','reviewer',true);
 PERFORM review_candidate('s','m','c3','reviewer',true);
 IF publish_candidate('s','m','c2','owner','r1',1,'r2')<>2 THEN RAISE EXCEPTION 'generation'; END IF;
 BEGIN PERFORM rollback_map('s','m','reviewer','r2',2,'r1'); RAISE EXCEPTION 'reviewer rollback'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF rollback_map('s','m','owner','r2',2,'r1')<>3 THEN RAISE EXCEPTION 'rollback generation'; END IF;
 BEGIN PERFORM publish_candidate('s','m','c3','owner','r1',3,'r3'); RAISE EXCEPTION 'ABA bypass'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF (SELECT count(*) FROM revisions WHERE space_id='s' AND map_id='m')<>2 THEN RAISE EXCEPTION 'revision lost'; END IF;
 IF (SELECT count(*) FROM map_events WHERE space_id='s' AND map_id='m')<>3 THEN RAISE EXCEPTION 'audit lost'; END IF;
 UPDATE spaces SET revoked_at=clock_timestamp() WHERE id='s';
 BEGIN PERFORM rollback_map('s','m','owner','r1',3,'r2'); RAISE EXCEPTION 'revoked access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
