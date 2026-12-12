BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Optional operator-only read extension; no core schema-version change.
-- Project counts derive from actual rows; lifetime quota is not active usage.
CREATE OR REPLACE FUNCTION console_projects(p_after text,p_limit integer)
RETURNS TABLE(project_id text,revoked boolean,spaces bigint,lifetime_slots bigint,slot_limit bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 51 OR p_after IS NOT NULL AND p_after !~ '^[A-Za-z0-9_-]{1,80}$'
 THEN RAISE EXCEPTION 'invalid page' USING ERRCODE='22023';END IF;
 RETURN QUERY SELECT p.id,p.revoked_at IS NOT NULL,
 (SELECT count(*) FROM project_spaces ps JOIN ar_map.spaces s ON s.id=ps.space_id WHERE ps.project_id=p.id AND s.revoked_at IS NULL),
 coalesce(q.used,0),coalesce(q.max_units,100)
 FROM (SELECT id,revoked_at FROM projects WHERE p_after IS NULL OR id COLLATE "C">p_after COLLATE "C" ORDER BY id COLLATE "C" LIMIT p_limit) p
 LEFT JOIN resource_quotas q ON q.kind='project_spaces' AND q.scope_id=p.id
 ORDER BY p.id COLLATE "C";
END $$;
-- No actor identifiers, login principals, raw map data, tokens or consent flags.
CREATE OR REPLACE FUNCTION console_project_activity(p_project text,p_before bigint,p_limit integer)
RETURNS TABLE(event_id bigint,action text,occurred_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF p_project IS NULL OR p_project !~ '^[A-Za-z0-9_-]{1,80}$' OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 51 OR p_before<=0
 THEN RAISE EXCEPTION 'invalid page' USING ERRCODE='22023';END IF;
 RETURN QUERY SELECT e.id,e.action,e.created_at FROM control_events e
 WHERE e.project_id=p_project AND (p_before IS NULL OR e.id<p_before) ORDER BY e.id DESC LIMIT p_limit;
END $$;
CREATE INDEX IF NOT EXISTS console_projects_order_v1 ON projects(id COLLATE "C");
CREATE INDEX IF NOT EXISTS console_control_events_page_v1 ON control_events(project_id,id DESC);
REVOKE ALL ON FUNCTION console_projects(text,integer),console_project_activity(text,bigint,integer) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange;
GRANT EXECUTE ON FUNCTION console_projects(text,integer),console_project_activity(text,bigint,integer) TO ar_map_control;
COMMIT;
