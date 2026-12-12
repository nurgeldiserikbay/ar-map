BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Optional operator-only read extension. Only project aggregates, never actor IDs.
CREATE INDEX IF NOT EXISTS console_request_minute_v1 ON request_windows(project_id,minute,kind);
CREATE OR REPLACE FUNCTION console_project_usage(p_project text)
RETURNS TABLE(window_minute bigint,read_count bigint,write_count bigint,upload_count bigint,quotas jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE tick bigint;
BEGIN
 IF p_project IS NULL OR p_project !~ '^[A-Za-z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'invalid project' USING ERRCODE='22023';END IF;
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=p_project) THEN RAISE EXCEPTION 'project unavailable' USING ERRCODE='P0002';END IF;
 tick:=floor(extract(epoch FROM statement_timestamp())/60)::bigint;
 RETURN QUERY SELECT tick,
 coalesce(sum(w.used) FILTER(WHERE w.kind='read'),0)::bigint,
 coalesce(sum(w.used) FILTER(WHERE w.kind='write'),0)::bigint,
 coalesce(sum(w.used) FILTER(WHERE w.kind='upload'),0)::bigint,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'used',q.used::text,'limit',q.max_units::text) ORDER BY q.kind COLLATE "C"),'[]'::jsonb)
 FROM resource_quotas q WHERE q.scope_id=p_project AND q.kind IN ('project_spaces','project_candidate_bytes','project_anchor_count'))
 FROM request_windows w WHERE w.project_id=p_project AND w.minute=tick;
END $$;
REVOKE ALL ON FUNCTION console_project_usage(text) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange;
GRANT EXECUTE ON FUNCTION console_project_usage(text) TO ar_map_control;
COMMIT;
