\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO projects(id) VALUES('p');
INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('p','o',false,true),('p','a',false,true);
INSERT INTO resource_quotas VALUES('project_spaces','p',0,1),('space_maps','s',0,1),('space_members','s',0,2),('candidate_count','s',0,2),('candidate_bytes','s',0,3),('anchor_count','s',0,1),('anchor_edits','s',0,1);
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','o','o',repeat('a',64),900);
SELECT ar_map.issue_session('p','a','a',repeat('b',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$
DECLARE t double precision[]:=ARRAY[1.,2.,3.]; q double precision[]:=ARRAY[0.,0.,0.,1.]; a record;
BEGIN
 PERFORM ar_map.create_space(repeat('a',64),'s','home');
 BEGIN PERFORM ar_map.create_space(repeat('a',64),'s2','home');RAISE EXCEPTION 'space limit';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 PERFORM ar_map.set_space_member(repeat('a',64),'s','a','contributor');
 PERFORM ar_map.set_space_member(repeat('a',64),'s','a','reader');
 PERFORM ar_map.remove_space_member(repeat('a',64),'s','a');
 PERFORM ar_map.set_space_member(repeat('a',64),'s','a','contributor');
 PERFORM ar_map.create_empty_map(repeat('a',64),'s','m','f');
 BEGIN PERFORM ar_map.create_empty_map(repeat('a',64),'s','m2','f2');RAISE EXCEPTION 'map limit';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 PERFORM ar_map.ingest_candidate(repeat('b',64),'s','m','f',NULL,0,'device','k','c1',convert_to('{}','UTF8'));
 SELECT * INTO a FROM ar_map.ingest_candidate(repeat('b',64),'s','m','f',NULL,0,'device','k','c2',convert_to('{}','UTF8'));
 IF NOT a.replayed OR a.candidate_id<>'c1' THEN RAISE EXCEPTION 'retry charged';END IF;
 BEGIN PERFORM ar_map.ingest_candidate(repeat('b',64),'s','m','f',NULL,0,'device','k2','c2',convert_to('{}','UTF8'));RAISE EXCEPTION 'byte limit';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 PERFORM ar_map.manage_review(repeat('a',64),'s','m','c1',true);
 PERFORM ar_map.manage_publish(repeat('a',64),'s','m','c1',NULL,0,'r1');
 PERFORM ar_map.create_anchor(repeat('b',64),'s','m','f','r1',1,t,q,'ak','a1');
 PERFORM ar_map.create_anchor(repeat('b',64),'s','m','f','r1',1,t,q,'ak','a2');
 BEGIN PERFORM ar_map.create_anchor(repeat('b',64),'s','m','f','r1',1,t,q,'ak2','a2');RAISE EXCEPTION 'anchor limit';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 PERFORM ar_map.mutate_anchor(repeat('b',64),'s','m','a1','r1',1,1,false,t,q);
 BEGIN PERFORM ar_map.mutate_anchor(repeat('b',64),'s','m','a1','r1',1,2,false,t,q);RAISE EXCEPTION 'edit limit';EXCEPTION WHEN SQLSTATE 'P0429' THEN NULL;END;
 PERFORM ar_map.mutate_anchor(repeat('b',64),'s','m','a1','r1',1,2,true,NULL,NULL);
 IF EXISTS(SELECT 1 FROM ar_map.resolve_anchor(repeat('b',64),'s','m','a1')) THEN RAISE EXCEPTION 'quota blocked deletion';END IF;
 BEGIN PERFORM 1 FROM ar_map.resource_quotas;RAISE EXCEPTION 'direct quota read';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT used FROM resource_quotas WHERE kind='candidate_count' AND scope_id='s')<>1 OR
 (SELECT used FROM resource_quotas WHERE kind='candidate_bytes' AND scope_id='s')<>2 OR
 (SELECT used FROM resource_quotas WHERE kind='space_members' AND scope_id='s')<>2 OR
 (SELECT used FROM resource_quotas WHERE kind='anchor_edits' AND scope_id='s')<>1 THEN RAISE EXCEPTION 'counter drift';END IF;
 IF EXISTS(SELECT 1 FROM spaces WHERE id='s2') THEN RAISE EXCEPTION 'partial space';END IF;
END $$;
ROLLBACK;
