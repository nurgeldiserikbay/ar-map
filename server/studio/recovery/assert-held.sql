\set ON_ERROR_STOP on
DO $$ BEGIN
 IF ar_map.runtime_schema_version()<>0 OR EXISTS(SELECT 1 FROM ar_map.sessions WHERE revoked_at IS NULL) THEN RAISE EXCEPTION 'restore not held or session revived'; END IF;
 IF (SELECT count(*) FROM ar_map.studio_tasks WHERE space_id='erased-space')<>2 OR (SELECT count(*) FROM ar_map.studio_receipts WHERE space_id='erased-space')<>1 THEN RAISE EXCEPTION 'backup fixture missing'; END IF;
 BEGIN PERFORM ar_map.recovery_release(repeat('0',64),true); RAISE EXCEPTION 'release before replay'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
