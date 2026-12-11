BEGIN;
CREATE ROLE ar_map_control NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA ar_map TO ar_map_control;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
CREATE TABLE control_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project_id text NOT NULL REFERENCES projects(id),
 actor_id text,
 action text NOT NULL CHECK(action IN ('project_create','actor_create','actor_policy','actor_revoke','project_revoke')),
 operator_login text NOT NULL,
 child_mode boolean,
 adult_write_consent boolean,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION control_create_project(p_project text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF p_project IS NULL OR p_project !~ '^[A-Za-z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'invalid project' USING ERRCODE='22023'; END IF;
 INSERT INTO projects(id) VALUES(p_project);
 INSERT INTO control_events(project_id,action,operator_login) VALUES(p_project,'project_create',session_user);
END $$;
CREATE FUNCTION control_set_actor(p_project text,p_actor text,p_child boolean,p_consent boolean,p_create boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF p_actor IS NULL OR p_actor !~ '^[A-Za-z0-9_-]{1,80}$' OR p_child IS NULL OR p_consent IS NULL OR p_create IS NULL OR (p_child AND p_consent) THEN RAISE EXCEPTION 'invalid policy' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM projects WHERE id=p_project AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'project unavailable' USING ERRCODE='42501'; END IF;
 IF p_create THEN
  INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES(p_project,p_actor,p_child,p_consent);
 ELSE
  UPDATE project_actors SET child_mode=p_child,adult_write_consent=p_consent WHERE project_id=p_project AND actor_id=p_actor AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'actor unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO control_events(project_id,actor_id,action,operator_login,child_mode,adult_write_consent)
 VALUES(p_project,p_actor,CASE WHEN p_create THEN 'actor_create' ELSE 'actor_policy' END,session_user,p_child,p_consent);
END $$;
CREATE FUNCTION control_revoke_actor(p_project text,p_actor text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 PERFORM 1 FROM projects WHERE id=p_project AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'project unavailable' USING ERRCODE='42501'; END IF;
 UPDATE project_actors SET revoked_at=clock_timestamp() WHERE project_id=p_project AND actor_id=p_actor AND revoked_at IS NULL;
 IF FOUND THEN INSERT INTO control_events(project_id,actor_id,action,operator_login) VALUES(p_project,p_actor,'actor_revoke',session_user); END IF;
END $$;
CREATE FUNCTION control_revoke_project(p_project text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 -- All runtime operations require an active project. Avoid project->session
 -- lock inversion: do not update individual sessions under the project lock.
 UPDATE projects SET revoked_at=clock_timestamp() WHERE id=p_project AND revoked_at IS NULL;
 IF FOUND THEN INSERT INTO control_events(project_id,action,operator_login) VALUES(p_project,'project_revoke',session_user); END IF;
END $$;
REVOKE ALL ON TABLE control_events FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_control;
REVOKE ALL ON FUNCTION control_create_project(text),control_set_actor(text,text,boolean,boolean,boolean),control_revoke_actor(text,text),control_revoke_project(text) FROM PUBLIC,ar_map_api,ar_map_identity;
GRANT EXECUTE ON FUNCTION control_create_project(text),control_set_actor(text,text,boolean,boolean,boolean),control_revoke_actor(text,text),control_revoke_project(text) TO ar_map_control;
COMMIT;
