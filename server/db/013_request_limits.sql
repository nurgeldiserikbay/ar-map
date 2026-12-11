BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- One bounded counter per provisioned project actor and request class, not
-- per token, IP, request or time window. Invalid tokens never allocate rows.
CREATE TABLE request_windows (
 project_id text NOT NULL REFERENCES projects(id),
 actor_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('read','write','upload')),
 minute bigint NOT NULL CHECK(minute>=0),
 used integer NOT NULL CHECK(used>0),
 PRIMARY KEY(project_id,actor_id,kind)
);
CREATE FUNCTION admit_request(p_digest text,p_kind text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; cap integer; tick bigint;
BEGIN
 cap:=CASE p_kind WHEN 'read' THEN 180 WHEN 'write' THEN 60 WHEN 'upload' THEN 6 ELSE NULL END;
 IF cap IS NULL THEN RAISE EXCEPTION 'invalid request class' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM sessions WHERE token_digest=p_digest AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR s.child_mode OR (p_kind<>'read' AND NOT s.adult_write_consent)
 THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM projects WHERE id=s.project_id AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 tick:=floor(extract(epoch FROM clock_timestamp())/60)::bigint;
 INSERT INTO request_windows(project_id,actor_id,kind,minute,used) VALUES(s.project_id,s.actor_id,p_kind,tick,1)
 ON CONFLICT(project_id,actor_id,kind) DO UPDATE
 SET minute=greatest(request_windows.minute,excluded.minute),
 used=CASE WHEN request_windows.minute<excluded.minute THEN 1 ELSE request_windows.used+1 END
 WHERE request_windows.minute<excluded.minute OR request_windows.used<cap;
 RETURN FOUND;
END $$;
REVOKE ALL ON TABLE request_windows FROM PUBLIC,ar_map_api,ar_map_identity;
REVOKE ALL ON FUNCTION admit_request(text,text) FROM PUBLIC,ar_map_identity;
GRANT EXECUTE ON FUNCTION admit_request(text,text) TO ar_map_api;
COMMIT;
