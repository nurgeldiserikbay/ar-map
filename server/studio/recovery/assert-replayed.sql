\set ON_ERROR_STOP on
DO $$ BEGIN
 IF ar_map.runtime_schema_version()<>0 OR EXISTS(SELECT 1 FROM ar_map.sessions WHERE revoked_at IS NULL) THEN RAISE EXCEPTION 'restore released or session revived'; END IF;
 IF EXISTS(SELECT 1 FROM ar_map.studio_tasks WHERE space_id='erased-space') OR EXISTS(SELECT 1 FROM ar_map.studio_receipts WHERE space_id='erased-space') OR EXISTS(SELECT 1 FROM ar_map.maps WHERE space_id='erased-space') OR EXISTS(SELECT 1 FROM ar_map.candidate_payloads WHERE space_id='erased-space') OR NOT EXISTS(SELECT 1 FROM ar_map.erased_spaces WHERE space_id='erased-space') THEN RAISE EXCEPTION 'erased Studio data revived'; END IF;
 IF (SELECT count(*) FROM ar_map.studio_tasks WHERE space_id='retained-space')<>2 OR (SELECT count(*) FROM ar_map.studio_receipts WHERE space_id='retained-space')<>1 THEN RAISE EXCEPTION 'retained data missing'; END IF;
 IF has_function_privilege('ar_map_api','ar_map.studio_submit(text,text,text,text,text,text,jsonb,text,bytea)','EXECUTE') OR has_function_privilege('ar_map_api','ar_map.studio_revision_history(text,text,text)','EXECUTE') OR has_table_privilege('ar_map_api','ar_map.studio_receipts','SELECT') THEN RAISE EXCEPTION 'Studio grants unexpectedly enabled'; END IF;
END $$;
