\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO spaces(id,scope) VALUES('s','home');
INSERT INTO space_members VALUES('s','a','contributor'),('s','o','owner'),('s','r','reader');
INSERT INTO projects(id) VALUES('p'),('p2');
INSERT INTO project_spaces VALUES('p','s'),('p2','s');
INSERT INTO maps(space_id,id,frame_id) VALUES('s','m','f');
INSERT INTO sessions(id,project_id,actor_id,token_digest,expires_at,adult_write_consent,child_mode)
VALUES('a','p','a',repeat('a',64),clock_timestamp()+interval '1 hour',true,false),
('o','p','o',repeat('b',64),clock_timestamp()+interval '1 hour',true,false),
('r','p','r',repeat('c',64),clock_timestamp()+interval '1 hour',false,false),
('other','p2','a',repeat('d',64),clock_timestamp()+interval '1 hour',true,false),
('kid','p','a',repeat('e',64),clock_timestamp()+interval '1 hour',true,true);
DO $$
DECLARE a record; t double precision[]:=ARRAY[1.,2.,3.];q double precision[]:=ARRAY[0.,0.,0.,1.];
BEGIN
 PERFORM ingest_candidate(repeat('a',64),'s','m','f',NULL,0,'device','k1','c1',convert_to('{}','UTF8'));
 PERFORM manage_review(repeat('b',64),'s','m','c1',true);
 PERFORM manage_publish(repeat('b',64),'s','m','c1',NULL,0,'r1');
 SELECT * INTO a FROM create_anchor(repeat('a',64),'s','m','f','r1',1,t,q,'key','a1');
 IF a.anchor_id<>'a1' OR a.replayed THEN RAISE EXCEPTION 'create';END IF;
 SELECT * INTO a FROM create_anchor(repeat('a',64),'s','m','f','r1',1,t,q,'key','a2');
 IF a.anchor_id<>'a1' OR NOT a.replayed THEN RAISE EXCEPTION 'retry';END IF;
 BEGIN PERFORM create_anchor(repeat('a',64),'s','m','f','r1',1,ARRAY[2.,2.,3.]::double precision[],q,'key','a2');RAISE EXCEPTION 'retry conflict';EXCEPTION WHEN unique_violation THEN NULL;END;
 BEGIN PERFORM create_anchor(repeat('a',64),'s','m','f','r1',1,t,ARRAY[0.,0.,0.,0.]::double precision[],'bad','bad');RAISE EXCEPTION 'invalid quaternion';EXCEPTION WHEN check_violation THEN NULL;END;
 IF NOT EXISTS(SELECT 1 FROM resolve_anchor(repeat('c',64),'s','m','a1')) THEN RAISE EXCEPTION 'reader missing';END IF;
 IF EXISTS(SELECT 1 FROM resolve_anchor(repeat('d',64),'s','m','a1')) THEN RAISE EXCEPTION 'project leak';END IF;
 BEGIN PERFORM resolve_anchor(repeat('e',64),'s','m','a1');RAISE EXCEPTION 'child leak';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM ingest_candidate(repeat('a',64),'s','m','f','r1',1,'device','k2','c2',convert_to('{}','UTF8'));
 PERFORM manage_review(repeat('b',64),'s','m','c2',true);
 PERFORM manage_publish(repeat('b',64),'s','m','c2','r1',1,'r2');
 PERFORM create_anchor(repeat('a',64),'s','m','f','r2',2,t,q,'key2','a2');
 BEGIN PERFORM create_anchor(repeat('a',64),'s','m','f','r1',1,t,q,'key3','a3');RAISE EXCEPTION 'stale bypass';EXCEPTION WHEN serialization_failure THEN NULL;END;
 PERFORM manage_rollback(repeat('b',64),'s','m','r2',2,'r1');
 IF EXISTS(SELECT 1 FROM resolve_anchor(repeat('a',64),'s','m','a2')) THEN RAISE EXCEPTION 'discarded branch leak';END IF;
 IF NOT EXISTS(SELECT 1 FROM resolve_anchor(repeat('a',64),'s','m','a1')) THEN RAISE EXCEPTION 'ancestor anchor missing';END IF;
END $$;
ROLLBACK;
