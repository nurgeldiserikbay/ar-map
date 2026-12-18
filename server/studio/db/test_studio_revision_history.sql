\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
SELECT ar_map.control_create_project('history-project');
SELECT ar_map.control_create_project('history-foreign');
SELECT ar_map.control_set_actor('history-project','owner',false,true,true);
SELECT ar_map.control_set_actor('history-project','worker',false,true,true);
SELECT ar_map.control_set_actor('history-project','reviewer',false,true,true);
SELECT ar_map.control_set_actor('history-foreign','owner',false,true,true);
SELECT ar_map.issue_session('history-project','owner','history-owner',repeat('a',64),900);
SELECT ar_map.issue_session('history-project','worker','history-worker',repeat('b',64),900);
SELECT ar_map.issue_session('history-project','reviewer','history-reviewer',repeat('c',64),900);
SELECT ar_map.issue_session('history-foreign','owner','history-foreign-owner',repeat('d',64),900);
SELECT ar_map.create_space(repeat('a',64),'history-space','home');
SELECT ar_map.create_empty_map(repeat('a',64),'history-space','map','frame');
SELECT ar_map.create_empty_map(repeat('a',64),'history-space','other-map','frame');
SELECT ar_map.set_space_member(repeat('a',64),'history-space','worker','contributor');
SELECT ar_map.set_space_member(repeat('a',64),'history-space','reviewer','reviewer');
SET LOCAL ROLE ar_map_api;
DO $$ BEGIN
 BEGIN PERFORM studio_revision_history(repeat('a',64),'history-space','map'); RAISE EXCEPTION 'premature history grant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
GRANT EXECUTE ON FUNCTION studio_revision_history(text,text,text) TO ar_map_api;
SET LOCAL ROLE ar_map_api;
DO $$
DECLARE j jsonb;
BEGIN
 j:=studio_revision_history(repeat('a',64),'history-space','map');
 IF j IS DISTINCT FROM '{"headRevision":null,"generation":"0","revisions":[],"truncated":false}'::jsonb THEN RAISE EXCEPTION 'empty history'; END IF;
 BEGIN PERFORM studio_revision_history(repeat('b',64),'history-space','map'); RAISE EXCEPTION 'worker history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_revision_history(repeat('c',64),'history-space','map'); RAISE EXCEPTION 'reviewer history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_revision_history(repeat('d',64),'history-space','map'); RAISE EXCEPTION 'same actor foreign project history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_revision_history(repeat('e',64),'history-space','map'); RAISE EXCEPTION 'invalid session history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio_revision_history(repeat('a',64),'history-space','missing'); RAISE EXCEPTION 'missing map history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM ingest_candidate(repeat('b',64),'history-space','map','frame',NULL,0,'device','key1','c1',convert_to('{}','UTF8'));
 PERFORM manage_review(repeat('c',64),'history-space','map','c1',true);
 PERFORM manage_publish(repeat('a',64),'history-space','map','c1',NULL,0,'r1');
 PERFORM ingest_candidate(repeat('b',64),'history-space','map','frame','r1',1,'device','key2','c2',convert_to('{"version":2}','UTF8'));
 PERFORM manage_review(repeat('c',64),'history-space','map','c2',true);
 PERFORM manage_publish(repeat('a',64),'history-space','map','c2','r1',1,'r2');
 j:=studio_revision_history(repeat('a',64),'history-space','map');
 IF j->>'headRevision' IS DISTINCT FROM 'r2' OR j->>'generation' IS DISTINCT FROM '2'
 OR jsonb_array_length(j->'revisions')<>2 OR j#>>'{revisions,0,revisionId}' IS DISTINCT FROM 'r2'
 OR j#>>'{revisions,0,parentRevision}' IS DISTINCT FROM 'r1' OR j#>>'{revisions,1,revisionId}' IS DISTINCT FROM 'r1'
 OR j#>'{revisions,1,parentRevision}' IS DISTINCT FROM 'null'::jsonb
 OR j#>>'{revisions,0,mapSha256}' IS DISTINCT FROM encode(sha256(convert_to('{"version":2}','UTF8')),'hex')
 OR j#>>'{revisions,1,mapSha256}' IS DISTINCT FROM encode(sha256(convert_to('{}','UTF8')),'hex')
 OR (j#>>'{revisions,0,publishedAt}') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
 OR j->>'truncated' IS DISTINCT FROM 'false'
 OR (SELECT count(*) FROM jsonb_object_keys(j->'revisions'->0))<>4
 THEN RAISE EXCEPTION 'history snapshot/content'; END IF;
 IF jsonb_array_length(studio_revision_history(repeat('a',64),'history-space','other-map')->'revisions')<>0 THEN RAISE EXCEPTION 'other map history'; END IF;
 PERFORM manage_rollback(repeat('a',64),'history-space','map','r2',2,'r1');
 j:=studio_revision_history(repeat('a',64),'history-space','map');
 IF j->>'generation' IS DISTINCT FROM '3' OR j->>'headRevision' IS DISTINCT FROM 'r1' OR jsonb_array_length(j->'revisions')<>1 THEN RAISE EXCEPTION 'rollback history'; END IF;
 PERFORM ingest_candidate(repeat('b',64),'history-space','map','frame','r1',3,'device','key3','c3',convert_to('{"version":3}','UTF8'));
 PERFORM manage_review(repeat('c',64),'history-space','map','c3',true);
 PERFORM manage_publish(repeat('a',64),'history-space','map','c3','r1',3,'r3');
 j:=studio_revision_history(repeat('a',64),'history-space','map');
 IF j->>'generation' IS DISTINCT FROM '4' OR j->>'headRevision' IS DISTINCT FROM 'r3'
 OR jsonb_array_length(j->'revisions')<>2 OR j#>>'{revisions,1,revisionId}' IS DISTINCT FROM 'r1'
 THEN RAISE EXCEPTION 'abandoned branch in history'; END IF;
 BEGIN PERFORM manage_rollback(repeat('a',64),'history-space','map','r3',4,'r2'); RAISE EXCEPTION 'abandoned branch rollback'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;
\echo STUDIO_REVISION_HISTORY_OK
