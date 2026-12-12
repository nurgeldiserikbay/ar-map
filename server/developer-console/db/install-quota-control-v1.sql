BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Optional operator extension, installed only after migration 020.
-- Existing accounting and enforcement remain authoritative. No used-value edits.
CREATE TABLE IF NOT EXISTS console_quota_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project_id text NOT NULL REFERENCES projects(id),
 kind text NOT NULL CHECK(kind IN ('project_spaces','project_candidate_bytes','project_anchor_count')),
 old_limit bigint NOT NULL CHECK(old_limit>=0),
 new_limit bigint NOT NULL CHECK(new_limit>=0),
 used_at_change bigint NOT NULL CHECK(used_at_change>=0),
 operator_login text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS console_quota_events_page_v1 ON console_quota_events(project_id,id DESC);
CREATE OR REPLACE FUNCTION console_set_project_quota(p_project text,p_kind text,p_expected bigint,p_new bigint)
RETURNS TABLE(kind text,used bigint,max_units bigint,changed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE ceiling bigint; q resource_quotas%ROWTYPE;
BEGIN
 ceiling:=CASE p_kind WHEN 'project_spaces' THEN 100 WHEN 'project_candidate_bytes' THEN 4294967296 WHEN 'project_anchor_count' THEN 100000 ELSE NULL END;
 IF p_project IS NULL OR p_project !~ '^[A-Za-z0-9_-]{1,80}$' OR ceiling IS NULL OR p_expected IS NULL OR p_expected<0 OR p_new IS NULL OR p_new<0 OR p_new>ceiling
 THEN RAISE EXCEPTION 'invalid quota change' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM projects p WHERE p.id=p_project AND p.revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'project unavailable' USING ERRCODE='42501';END IF;
 -- Materialize an unused default row, safely serialized with concurrent reservations.
 INSERT INTO resource_quotas(kind,scope_id,used,max_units) VALUES(p_kind,p_project,0,ceiling)
 ON CONFLICT ON CONSTRAINT resource_quotas_pkey DO NOTHING;
 SELECT * INTO q FROM resource_quotas r WHERE r.kind=p_kind AND r.scope_id=p_project FOR UPDATE;
 IF q.max_units<>p_expected THEN RAISE EXCEPTION 'stale quota' USING ERRCODE='40001';END IF;
 IF q.max_units=p_new THEN RETURN QUERY SELECT q.kind,q.used,q.max_units,false;RETURN;END IF;
 UPDATE resource_quotas r SET max_units=p_new WHERE r.kind=p_kind AND r.scope_id=p_project;
 INSERT INTO console_quota_events(project_id,kind,old_limit,new_limit,used_at_change,operator_login)
 VALUES(p_project,p_kind,q.max_units,p_new,q.used,session_user);
 RETURN QUERY SELECT q.kind,q.used,p_new,true;
END $$;
CREATE OR REPLACE FUNCTION console_quota_history(p_project text,p_before bigint,p_limit integer)
RETURNS TABLE(event_id bigint,kind text,old_limit bigint,new_limit bigint,used_at_change bigint,occurred_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF p_project IS NULL OR p_project !~ '^[A-Za-z0-9_-]{1,80}$' OR p_before<=0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 51 THEN RAISE EXCEPTION 'invalid page' USING ERRCODE='22023';END IF;
 RETURN QUERY SELECT e.id,e.kind,e.old_limit,e.new_limit,e.used_at_change,e.occurred_at FROM console_quota_events e WHERE e.project_id=p_project AND (p_before IS NULL OR e.id<p_before) ORDER BY e.id DESC LIMIT p_limit;
END $$;
REVOKE ALL ON TABLE console_quota_events FROM PUBLIC,ar_map_control,ar_map_api,ar_map_identity,ar_map_exchange;
REVOKE ALL ON FUNCTION console_set_project_quota(text,text,bigint,bigint),console_quota_history(text,bigint,integer) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange;
GRANT EXECUTE ON FUNCTION console_set_project_quota(text,text,bigint,bigint),console_quota_history(text,bigint,integer) TO ar_map_control;
COMMIT;
