BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Opt-in only. Installation requires a maintenance window and a load test.
CREATE TABLE IF NOT EXISTS console_admission_history_state (
 singleton boolean PRIMARY KEY CHECK(singleton),
 installed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO console_admission_history_state(singleton) VALUES(true) ON CONFLICT DO NOTHING;
-- A fixed ring of 168 hourly slots per shard and project. Eight shards reduce
-- contention across actors. No actor IDs or individual request records stored.
CREATE TABLE IF NOT EXISTS console_admission_hours (
 project_id text NOT NULL REFERENCES projects(id),
 shard smallint NOT NULL CHECK(shard BETWEEN 0 AND 7),
 slot smallint NOT NULL CHECK(slot BETWEEN 0 AND 167),
 epoch_hour bigint NOT NULL CHECK(epoch_hour>=0 AND slot=epoch_hour%168),
 read_count bigint NOT NULL CHECK(read_count>=0),
 write_count bigint NOT NULL CHECK(write_count>=0),
 upload_count bigint NOT NULL CHECK(upload_count>=0),
 PRIMARY KEY(project_id,shard,slot)
);
CREATE OR REPLACE FUNCTION console_count_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE h bigint; sh smallint; delta bigint;
BEGIN
 IF TG_OP='INSERT' THEN delta:=NEW.used;
 ELSIF NEW.minute>OLD.minute THEN delta:=NEW.used;
 ELSIF NEW.minute=OLD.minute THEN delta:=NEW.used::bigint-OLD.used;
 ELSE RETURN NEW;
 END IF;
 IF delta<=0 THEN RETURN NEW;END IF;
 h:=floor(extract(epoch FROM clock_timestamp())/3600)::bigint;
 sh:=(hashtextextended(NEW.actor_id,0)&7)::smallint;
 INSERT INTO console_admission_hours AS a(project_id,shard,slot,epoch_hour,read_count,write_count,upload_count)
 VALUES(NEW.project_id,sh,(h%168)::smallint,h,
 CASE WHEN NEW.kind='read' THEN delta ELSE 0 END,
 CASE WHEN NEW.kind='write' THEN delta ELSE 0 END,
 CASE WHEN NEW.kind='upload' THEN delta ELSE 0 END)
 ON CONFLICT(project_id,shard,slot) DO UPDATE SET
 epoch_hour=excluded.epoch_hour,
 read_count=CASE WHEN a.epoch_hour=excluded.epoch_hour THEN a.read_count+excluded.read_count ELSE excluded.read_count END,
 write_count=CASE WHEN a.epoch_hour=excluded.epoch_hour THEN a.write_count+excluded.write_count ELSE excluded.write_count END,
 upload_count=CASE WHEN a.epoch_hour=excluded.epoch_hour THEN a.upload_count+excluded.upload_count ELSE excluded.upload_count END
 WHERE a.epoch_hour<=excluded.epoch_hour;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS console_admission_history ON request_windows;
CREATE TRIGGER console_admission_history AFTER INSERT OR UPDATE OF minute,used ON request_windows FOR EACH ROW EXECUTE FUNCTION console_count_admission();
CREATE OR REPLACE FUNCTION console_admission_history(p_project text,p_hours integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE h bigint; result jsonb;
BEGIN
 IF p_project IS NULL OR p_project !~ '^[A-Za-z0-9_-]{1,80}$' OR p_hours IS NULL OR p_hours NOT BETWEEN 1 AND 168 THEN RAISE EXCEPTION 'invalid range' USING ERRCODE='22023';END IF;
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=p_project) THEN RAISE EXCEPTION 'project unavailable' USING ERRCODE='P0002';END IF;
 h:=floor(extract(epoch FROM statement_timestamp())/3600)::bigint;
 SELECT coalesce(jsonb_agg(jsonb_build_object('hour',v.epoch_hour::text,'read',v.r::text,'write',v.w::text,'upload',v.u::text) ORDER BY v.epoch_hour),'[]'::jsonb) INTO result
 FROM (SELECT a.epoch_hour,sum(a.read_count) r,sum(a.write_count) w,sum(a.upload_count) u FROM console_admission_hours a
 WHERE a.project_id=p_project AND a.epoch_hour BETWEEN h-p_hours+1 AND h GROUP BY a.epoch_hour) v;
 RETURN jsonb_build_object('installedAt',(SELECT installed_at FROM console_admission_history_state WHERE singleton),'asOf',statement_timestamp(),'items',result);
END $$;
-- Bounded manual maintenance removes physically stale aggregate rows.
CREATE OR REPLACE FUNCTION console_prune_admission_history(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE n integer; h bigint;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 THEN RAISE EXCEPTION 'invalid batch size' USING ERRCODE='22023';END IF;
 h:=floor(extract(epoch FROM clock_timestamp())/3600)::bigint;
 WITH victims AS (SELECT project_id,shard,slot FROM console_admission_hours WHERE epoch_hour<h-167 ORDER BY epoch_hour,project_id,shard,slot LIMIT p_limit FOR UPDATE SKIP LOCKED)
 DELETE FROM console_admission_hours a USING victims v WHERE (a.project_id,a.shard,a.slot)=(v.project_id,v.shard,v.slot);
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $$;
CREATE INDEX IF NOT EXISTS console_admission_hours_age ON console_admission_hours(epoch_hour);
REVOKE ALL ON TABLE console_admission_hours,console_admission_history_state FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
REVOKE ALL ON FUNCTION console_count_admission(),console_admission_history(text,integer),console_prune_admission_history(integer) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
GRANT EXECUTE ON FUNCTION console_admission_history(text,integer),console_prune_admission_history(integer) TO ar_map_control;
COMMIT;
