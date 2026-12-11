BEGIN;
SET LOCAL ROLE ar_map_owner;
-- DDL creation namespace first; runtime functions retain pg_catalog first.
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Space membership is global to a space, not a per-project ACL.
-- Only a trusted administrator may share an existing space with another project.
CREATE TABLE space_admin_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 space_id text NOT NULL REFERENCES spaces(id),
 project_id text NOT NULL REFERENCES projects(id),
 actor_id text NOT NULL,
 action text NOT NULL CHECK(action IN ('create','member_set','member_remove','map_create','revoke')),
 target_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION space_creator(p_digest text)
RETURNS sessions LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest AND revoked_at IS NULL
 AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR s.child_mode OR NOT s.adult_write_consent THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM projects WHERE id=s.project_id AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 RETURN s;
END $$;
CREATE FUNCTION create_space(p_digest text,p_id text,p_scope text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 s:=space_creator(p_digest);
 IF p_scope IS NULL OR p_scope NOT IN ('home','venue') OR p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{1,80}$'
 THEN RAISE EXCEPTION 'invalid space' USING ERRCODE='22023'; END IF;
 INSERT INTO spaces(id,scope) VALUES(p_id,p_scope);
 INSERT INTO project_spaces VALUES(s.project_id,p_id);
 INSERT INTO space_members VALUES(p_id,s.actor_id,'owner');
 INSERT INTO space_admin_events(space_id,project_id,actor_id,action,target_id) VALUES(p_id,s.project_id,s.actor_id,'create',p_id);
 RETURN p_id;
END $$;
-- Serialize all administration on the space row. Never upgrade a shared
-- row lock to exclusive: acquire exclusive before checking membership.
CREATE FUNCTION lock_owned_space(p_digest text,p_space text)
RETURNS sessions LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 s:=space_creator(p_digest);
 PERFORM 1 FROM project_spaces WHERE project_id=s.project_id AND space_id=p_space FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM spaces WHERE id=p_space AND revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM space_members WHERE space_id=p_space AND actor_id=s.actor_id AND role='owner' FOR SHARE;
 IF NOT FOUND OR s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 RETURN s;
END $$;
CREATE FUNCTION set_space_member(p_digest text,p_space text,p_target text,p_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 s:=lock_owned_space(p_digest,p_space);
 IF p_target IS NULL OR p_target=s.actor_id OR p_role IS NULL OR p_role NOT IN ('reader','contributor','reviewer')
 THEN RAISE EXCEPTION 'invalid member' USING ERRCODE='22023'; END IF;
 -- Target must be a provisioned active actor in the owner's project.
 -- Membership is global: forbid editing on spaces shared across projects.
 IF (SELECT count(*) FROM project_spaces WHERE space_id=p_space)<>1
 THEN RAISE EXCEPTION 'shared space administration requires operator' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM project_actors WHERE project_id=s.project_id AND actor_id=p_target AND revoked_at IS NULL AND NOT child_mode;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid member' USING ERRCODE='22023'; END IF;
 INSERT INTO space_members(space_id,actor_id,role) VALUES(p_space,p_target,p_role)
 ON CONFLICT(space_id,actor_id) DO UPDATE SET role=excluded.role WHERE space_members.role<>'owner';
 IF NOT FOUND THEN RAISE EXCEPTION 'owner immutable' USING ERRCODE='22023'; END IF;
 INSERT INTO space_admin_events(space_id,project_id,actor_id,action,target_id) VALUES(p_space,s.project_id,s.actor_id,'member_set',p_target);
END $$;
CREATE FUNCTION remove_space_member(p_digest text,p_space text,p_target text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 s:=lock_owned_space(p_digest,p_space);
 IF p_target IS NULL OR p_target=s.actor_id THEN RAISE EXCEPTION 'invalid member' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM project_spaces WHERE space_id=p_space)<>1 THEN RAISE EXCEPTION 'shared space administration requires operator' USING ERRCODE='42501'; END IF;
 DELETE FROM space_members WHERE space_id=p_space AND actor_id=p_target AND role<>'owner';
 IF FOUND THEN INSERT INTO space_admin_events(space_id,project_id,actor_id,action,target_id) VALUES(p_space,s.project_id,s.actor_id,'member_remove',p_target); END IF;
END $$;
CREATE FUNCTION create_empty_map(p_digest text,p_space text,p_map text,p_frame text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 s:=lock_owned_space(p_digest,p_space);
 INSERT INTO maps(space_id,id,frame_id) VALUES(p_space,p_map,p_frame);
 INSERT INTO space_admin_events(space_id,project_id,actor_id,action,target_id) VALUES(p_space,s.project_id,s.actor_id,'map_create',p_map);
 RETURN p_map;
END $$;
CREATE FUNCTION revoke_space(p_digest text,p_space text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE;
BEGIN
 s:=lock_owned_space(p_digest,p_space);
 IF (SELECT count(*) FROM project_spaces WHERE space_id=p_space)<>1 THEN RAISE EXCEPTION 'shared space administration requires operator' USING ERRCODE='42501'; END IF;
 UPDATE spaces SET revoked_at=clock_timestamp() WHERE id=p_space;
 INSERT INTO space_admin_events(space_id,project_id,actor_id,action,target_id) VALUES(p_space,s.project_id,s.actor_id,'revoke',p_space);
END $$;
REVOKE ALL ON TABLE space_admin_events FROM PUBLIC;
REVOKE ALL ON FUNCTION space_creator(text),lock_owned_space(text,text),create_space(text,text,text),set_space_member(text,text,text,text),remove_space_member(text,text,text),create_empty_map(text,text,text,text),revoke_space(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_space(text,text,text),set_space_member(text,text,text,text),remove_space_member(text,text,text),create_empty_map(text,text,text,text),revoke_space(text,text) TO ar_map_api;
COMMIT;
