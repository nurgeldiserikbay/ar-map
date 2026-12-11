BEGIN;
CREATE SCHEMA ar_map;
SET LOCAL search_path = ar_map, pg_catalog;

-- Actor IDs are supplied ONLY by the trusted backend after authentication.
-- This schema is not a public SQL API. End users must not get DB credentials.
CREATE TABLE spaces (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  scope text NOT NULL CHECK (scope IN ('home','venue','street')),
  revoked_at timestamptz
);
CREATE TABLE space_members (
  space_id text NOT NULL REFERENCES spaces(id),
  actor_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('reader','contributor','reviewer','owner')),
  PRIMARY KEY (space_id,actor_id)
);
CREATE TABLE maps (
  space_id text NOT NULL REFERENCES spaces(id),
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  frame_id text NOT NULL CHECK (frame_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  head_revision text,
  generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0),
  PRIMARY KEY (space_id,id)
);
-- Blob bytes must be verified against the digest by the storage adapter.
-- The DB stores immutable references, not images or client-controlled URLs.
CREATE TABLE candidates (
  space_id text NOT NULL,
  map_id text NOT NULL,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  submitter text NOT NULL,
  base_revision text,
  base_generation bigint NOT NULL CHECK (base_generation >= 0),
  frame_id text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 10485760),
  object_key text NOT NULL UNIQUE,
  producer text NOT NULL CHECK (producer IN ('device','synthetic')),
  state text NOT NULL DEFAULT 'quarantined' CHECK (state IN ('quarantined','accepted','rejected','published')),
  reviewed_by text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (space_id,map_id,id),
  FOREIGN KEY (space_id,map_id) REFERENCES maps(space_id,id),
  CHECK ((state='quarantined' AND reviewed_by IS NULL) OR
         (state<>'quarantined' AND reviewed_by IS NOT NULL AND reviewed_by<>submitter)),
  CHECK (producer='device' OR state IN ('quarantined','rejected'))
);
CREATE TABLE revisions (
  space_id text NOT NULL,
  map_id text NOT NULL,
  id text NOT NULL,
  parent_revision text,
  candidate_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (space_id,map_id,id),
  UNIQUE (space_id,map_id,candidate_id),
  FOREIGN KEY (space_id,map_id) REFERENCES maps(space_id,id),
  FOREIGN KEY (space_id,map_id,candidate_id) REFERENCES candidates(space_id,map_id,id),
  FOREIGN KEY (space_id,map_id,parent_revision) REFERENCES revisions(space_id,map_id,id)
);
ALTER TABLE maps ADD CONSTRAINT head_fk FOREIGN KEY(space_id,id,head_revision)
  REFERENCES revisions(space_id,map_id,id);
ALTER TABLE candidates ADD CONSTRAINT candidate_base_fk FOREIGN KEY(space_id,map_id,base_revision)
  REFERENCES revisions(space_id,map_id,id);
CREATE TABLE map_events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  space_id text NOT NULL,
  map_id text NOT NULL,
  generation bigint NOT NULL,
  revision_id text,
  actor_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('publish','rollback')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(space_id,map_id,generation),
  FOREIGN KEY(space_id,map_id,revision_id) REFERENCES revisions(space_id,map_id,id)
);
CREATE INDEX candidate_queue ON candidates(space_id,map_id,created_at) WHERE state='quarantined';
CREATE INDEX membership_actor ON space_members(actor_id,space_id);

-- Serialize mutations with revocation by locking the space first.
CREATE FUNCTION require_role(p_space text,p_actor text,p_roles text[])
RETURNS void LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
BEGIN
  PERFORM 1 FROM spaces WHERE id=p_space AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM space_members WHERE space_id=p_space AND actor_id=p_actor AND role=ANY(p_roles) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
END $$;

CREATE FUNCTION review_candidate(p_space text,p_map text,p_candidate text,p_actor text,p_accept boolean)
RETURNS void LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
BEGIN
  PERFORM require_role(p_space,p_actor,ARRAY['reviewer','owner']);
  IF p_accept IS NULL THEN RAISE EXCEPTION 'invalid decision' USING ERRCODE='22023'; END IF;
  UPDATE candidates SET state=CASE WHEN p_accept THEN 'accepted' ELSE 'rejected' END,reviewed_by=p_actor
   WHERE space_id=p_space AND map_id=p_map AND id=p_candidate AND state='quarantined'
     AND submitter<>p_actor AND (NOT p_accept OR producer='device');
  IF NOT FOUND THEN RAISE EXCEPTION 'candidate not reviewable' USING ERRCODE='22023'; END IF;
END $$;

CREATE FUNCTION publish_candidate(p_space text,p_map text,p_candidate text,p_actor text,p_expected_revision text,p_expected_generation bigint,p_revision text)
RETURNS bigint LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE h maps%ROWTYPE; c candidates%ROWTYPE; g bigint;
BEGIN
  PERFORM require_role(p_space,p_actor,ARRAY['reviewer','owner']);
  SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
  IF h.head_revision IS DISTINCT FROM p_expected_revision OR h.generation IS DISTINCT FROM p_expected_generation
    THEN RAISE EXCEPTION 'stale head' USING ERRCODE='40001'; END IF;
  SELECT * INTO c FROM candidates WHERE space_id=p_space AND map_id=p_map AND id=p_candidate FOR UPDATE;
  IF NOT FOUND OR c.state<>'accepted' OR c.producer<>'device' OR c.submitter=p_actor
    THEN RAISE EXCEPTION 'candidate not publishable' USING ERRCODE='22023'; END IF;
  IF c.base_revision IS DISTINCT FROM h.head_revision OR c.base_generation<>h.generation OR c.frame_id<>h.frame_id
    THEN RAISE EXCEPTION 'candidate base mismatch' USING ERRCODE='40001'; END IF;
  IF p_revision IS NULL OR p_revision !~ '^[A-Za-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'invalid revision' USING ERRCODE='22023'; END IF;
  INSERT INTO revisions(space_id,map_id,id,parent_revision,candidate_id)
    VALUES(p_space,p_map,p_revision,h.head_revision,p_candidate);
  UPDATE candidates SET state='published' WHERE space_id=p_space AND map_id=p_map AND id=p_candidate;
  UPDATE maps SET head_revision=p_revision,generation=generation+1
    WHERE space_id=p_space AND id=p_map RETURNING generation INTO g;
  INSERT INTO map_events(space_id,map_id,generation,revision_id,actor_id,action)
    VALUES(p_space,p_map,g,p_revision,p_actor,'publish');
  RETURN g;
END $$;

CREATE FUNCTION rollback_map(p_space text,p_map text,p_actor text,p_expected_revision text,p_expected_generation bigint,p_target text)
RETURNS bigint LANGUAGE plpgsql SET search_path=ar_map,pg_catalog AS $$
DECLARE h maps%ROWTYPE; g bigint;
BEGIN
  PERFORM require_role(p_space,p_actor,ARRAY['owner']);
  SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='22023'; END IF;
  IF h.head_revision IS DISTINCT FROM p_expected_revision OR h.generation IS DISTINCT FROM p_expected_generation
    THEN RAISE EXCEPTION 'stale head' USING ERRCODE='40001'; END IF;
  -- Only an ancestor of the current revision, not an unrelated branch.
  IF NOT EXISTS(
    WITH RECURSIVE ancestors(id,parent_revision) AS (
      SELECT id,parent_revision FROM revisions WHERE space_id=p_space AND map_id=p_map AND id=h.head_revision
      UNION ALL SELECT r.id,r.parent_revision FROM revisions r JOIN ancestors a ON r.id=a.parent_revision
        WHERE r.space_id=p_space AND r.map_id=p_map
    ) SELECT 1 FROM ancestors WHERE id=p_target AND id<>h.head_revision
  ) THEN RAISE EXCEPTION 'invalid rollback target' USING ERRCODE='22023'; END IF;
  UPDATE maps SET head_revision=p_target,generation=generation+1
    WHERE space_id=p_space AND id=p_map RETURNING generation INTO g;
  INSERT INTO map_events(space_id,map_id,generation,revision_id,actor_id,action)
    VALUES(p_space,p_map,g,p_target,p_actor,'rollback');
  RETURN g;
END $$;

-- No public access. Service grants, tenant authentication, deletion, and
-- project membership checks are explicitly separate deployment tasks.
REVOKE ALL ON SCHEMA ar_map FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ar_map FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ar_map FROM PUBLIC;
COMMIT;
