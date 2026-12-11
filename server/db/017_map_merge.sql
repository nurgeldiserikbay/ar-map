BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
CREATE TABLE merge_provenance (
 space_id text NOT NULL,target_map text NOT NULL,candidate_id text NOT NULL,
 target_revision text NOT NULL,target_generation bigint NOT NULL,
 source_map text NOT NULL,source_revision text NOT NULL,source_generation bigint NOT NULL,
 target_digest text NOT NULL CHECK(target_digest ~ '^[0-9a-f]{64}$'),
 source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
 request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 evidence jsonb NOT NULL CHECK(octet_length(evidence::text)<=131072),
 PRIMARY KEY(space_id,target_map,candidate_id),
 FOREIGN KEY(space_id,target_map,candidate_id) REFERENCES candidates(space_id,map_id,id) ON DELETE CASCADE,
 FOREIGN KEY(space_id,target_map,target_revision) REFERENCES revisions(space_id,map_id,id) ON DELETE CASCADE,
 FOREIGN KEY(space_id,source_map,source_revision) REFERENCES revisions(space_id,map_id,id) ON DELETE CASCADE,
 CHECK(target_map<>source_map)
);
-- Same-space only; space membership is the map ACL. Acquire both locks in
-- deterministic order, never upgrade a shared map lock later in this tx.
CREATE FUNCTION merge_inputs(p_digest text,p_space text,p_target text,p_source text,p_target_revision text,p_target_generation bigint,p_source_revision text,p_source_generation bigint)
RETURNS TABLE(map_id text,frame_id text,revision_id text,generation bigint,digest text,body bytea)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; n integer;
BEGIN
 s:=anchor_session(p_digest,p_space,true);
 IF p_target IS NULL OR p_source IS NULL OR p_target=p_source OR p_target_revision IS NULL OR p_source_revision IS NULL OR p_target_generation IS NULL OR p_source_generation IS NULL OR p_target_generation<1 OR p_source_generation<1 THEN RAISE EXCEPTION 'invalid merge' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM maps m WHERE m.space_id=p_space AND m.id IN(p_target,p_source) ORDER BY m.id COLLATE "C" FOR UPDATE;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>2 THEN RAISE EXCEPTION 'map unavailable' USING ERRCODE='P0002';END IF;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM maps m WHERE m.space_id=p_space AND m.id=p_target AND m.head_revision=p_target_revision AND m.generation=p_target_generation)
 OR NOT EXISTS(SELECT 1 FROM maps m WHERE m.space_id=p_space AND m.id=p_source AND m.head_revision=p_source_revision AND m.generation=p_source_generation)
 THEN RAISE EXCEPTION 'stale merge inputs' USING ERRCODE='40001';END IF;
 RETURN QUERY SELECT m.id,m.frame_id,r.id,m.generation,c.digest,p.body
 FROM maps m JOIN revisions r ON (r.space_id,r.map_id,r.id)=(m.space_id,m.id,m.head_revision)
 JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
 JOIN candidate_payloads p ON (p.space_id,p.map_id,p.candidate_id)=(c.space_id,c.map_id,c.id)
 WHERE m.space_id=p_space AND m.id IN(p_target,p_source) AND c.state='published'
 AND c.digest=encode(sha256(p.body),'hex') AND c.bytes=octet_length(p.body);
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>2 THEN RAISE EXCEPTION 'merge input integrity' USING ERRCODE='22023';END IF;
END $$;
-- Trusted adapter constructs the candidate from verified input bytes.
-- Revalidate both input heads/digests under locks in the submission tx.
CREATE FUNCTION stage_merge(p_digest text,p_space text,p_target text,p_source text,p_target_revision text,p_target_generation bigint,p_source_revision text,p_source_generation bigint,p_target_digest text,p_source_digest text,p_request_digest text,p_key text,p_id text,p_body bytea,p_evidence jsonb)
RETURNS TABLE(candidate_id text,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE n integer; f text; receipt record; prior merge_provenance%ROWTYPE;
BEGIN
 IF p_request_digest IS NULL OR p_request_digest !~ '^[0-9a-f]{64}$' OR p_evidence IS NULL OR jsonb_typeof(p_evidence)<>'object' OR octet_length(p_evidence::text)>131072 THEN RAISE EXCEPTION 'invalid evidence' USING ERRCODE='22023';END IF;
 SELECT count(*),max(i.frame_id) FILTER(WHERE i.map_id=p_target) INTO n,f
 FROM merge_inputs(p_digest,p_space,p_target,p_source,p_target_revision,p_target_generation,p_source_revision,p_source_generation) i
 WHERE (i.map_id=p_target AND i.digest=p_target_digest) OR (i.map_id=p_source AND i.digest=p_source_digest);
 IF n<>2 THEN RAISE EXCEPTION 'merge input changed' USING ERRCODE='40001';END IF;
 SELECT * INTO receipt FROM ingest_candidate(p_digest,p_space,p_target,f,p_target_revision,p_target_generation,'device',p_key,p_id,p_body);
 IF receipt.replayed THEN
  SELECT * INTO prior FROM merge_provenance m WHERE m.space_id=p_space AND m.target_map=p_target AND m.candidate_id=receipt.candidate_id;
  IF NOT FOUND OR prior.request_digest<>p_request_digest OR prior.source_map<>p_source OR prior.source_revision<>p_source_revision OR prior.source_generation<>p_source_generation OR prior.source_digest<>p_source_digest OR prior.target_digest<>p_target_digest THEN RAISE EXCEPTION 'merge idempotency conflict' USING ERRCODE='23505';END IF;
 ELSE
  INSERT INTO merge_provenance VALUES(p_space,p_target,receipt.candidate_id,p_target_revision,p_target_generation,p_source,p_source_revision,p_source_generation,p_target_digest,p_source_digest,p_request_digest,p_evidence);
 END IF;
 RETURN QUERY SELECT receipt.candidate_id,receipt.replayed;
END $$;
CREATE FUNCTION merge_evidence(p_digest text,p_space text,p_target text,p_candidate text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE actor text; m merge_provenance%ROWTYPE;
BEGIN
 actor:=management_actor(p_digest,p_space,ARRAY['reviewer','owner']);
 SELECT * INTO m FROM merge_provenance WHERE space_id=p_space AND target_map=p_target AND candidate_id=p_candidate;
 IF NOT FOUND THEN RAISE EXCEPTION 'merge unavailable' USING ERRCODE='P0002';END IF;
 RETURN jsonb_build_object('targetRevision',m.target_revision,'targetGeneration',m.target_generation::text,'sourceMapId',m.source_map,'sourceRevision',m.source_revision,'sourceGeneration',m.source_generation::text,'targetDigest',m.target_digest,'sourceDigest',m.source_digest,'requestDigest',m.request_digest,'evidence',m.evidence);
END $$;
REVOKE ALL ON TABLE merge_provenance FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_control,ar_map_exchange;
REVOKE ALL ON FUNCTION merge_inputs(text,text,text,text,text,bigint,text,bigint),stage_merge(text,text,text,text,text,bigint,text,bigint,text,text,text,text,text,bytea,jsonb),merge_evidence(text,text,text,text) FROM PUBLIC,ar_map_identity,ar_map_control,ar_map_exchange;
GRANT EXECUTE ON FUNCTION merge_inputs(text,text,text,text,text,bigint,text,bigint),stage_merge(text,text,text,text,text,bigint,text,bigint,text,text,text,text,text,bytea,jsonb),merge_evidence(text,text,text,text) TO ar_map_api;
COMMIT;
