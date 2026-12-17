BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Experimental foundation. Not in the production migration directory.
CREATE TABLE studio_tasks (
 project_id text NOT NULL,
 task_id text NOT NULL CHECK(task_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 space_id text NOT NULL,
 map_id text NOT NULL,
 frame_id text NOT NULL CHECK(frame_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 base_revision text CHECK(base_revision ~ '^[A-Za-z0-9_-]{1,80}$'),
 generation bigint NOT NULL CHECK(generation BETWEEN 0 AND 9007199254740991),
 assignee_id text NOT NULL CHECK(assignee_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 created_by text NOT NULL CHECK(created_by ~ '^[A-Za-z0-9_-]{1,80}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 cancelled_at timestamptz CHECK(cancelled_at>=created_at),
 PRIMARY KEY(project_id,task_id),
 UNIQUE(project_id,task_id,space_id,map_id,assignee_id),
 FOREIGN KEY(project_id,space_id) REFERENCES project_spaces(project_id,space_id) ON DELETE CASCADE,
 FOREIGN KEY(space_id,map_id) REFERENCES maps(space_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_tasks_space_map ON studio_tasks(space_id,map_id);
CREATE INDEX studio_tasks_project_space ON studio_tasks(project_id,space_id);
CREATE TABLE studio_receipts (
 project_id text NOT NULL,
 task_id text NOT NULL,
 space_id text NOT NULL,
 map_id text NOT NULL,
 actor_id text NOT NULL,
 candidate_id text NOT NULL,
 capture_id text NOT NULL CHECK(capture_id ~ '^[A-Za-z0-9_-]{1,80}$'),
 map_digest text NOT NULL CHECK(map_digest ~ '^[0-9a-f]{64}$'),
 manifest_digest text NOT NULL CHECK(manifest_digest ~ '^[0-9a-f]{64}$'),
 manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object' AND octet_length(manifest::text)<=8192),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(project_id,task_id),
 UNIQUE(space_id,map_id,candidate_id),
 FOREIGN KEY(project_id,task_id,space_id,map_id,actor_id)
 REFERENCES studio_tasks(project_id,task_id,space_id,map_id,assignee_id) ON DELETE CASCADE,
 FOREIGN KEY(space_id,map_id,candidate_id) REFERENCES candidates(space_id,map_id,id) ON DELETE CASCADE
);
REVOKE ALL ON studio_tasks,studio_receipts FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
-- No callable routines or grants yet. Task state, quota and receipt provenance
-- must be checked by atomic trusted SQL before enabling any runtime writes.
COMMIT;
