BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=pg_catalog,ar_map,pg_temp;
-- Owner-only current revision lineage. Metadata only; no payload or actor data.
-- The standard candidate quota is 512 per space. Traverse at most 513 rows
-- (one lookahead) even if an administrator raised the quota or data is cyclic.
CREATE FUNCTION ar_map.studio_revision_history(p_digest text,p_space text,p_map text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE h maps%ROWTYPE; result jsonb;
BEGIN
 PERFORM management_actor(p_digest,p_space,ARRAY['owner']);
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 -- Recheck expiration and policy after waiting for the current map snapshot.
 PERFORM management_actor(p_digest,p_space,ARRAY['owner']);
 WITH RECURSIVE lineage(revision_id,parent_revision,candidate_id,published_at,depth) AS (
  SELECT r.id,r.parent_revision,r.candidate_id,r.created_at,0 FROM revisions r
  WHERE r.space_id=p_space AND r.map_id=p_map AND r.id=h.head_revision
  UNION ALL
  SELECT r.id,r.parent_revision,r.candidate_id,r.created_at,l.depth+1
  FROM lineage l JOIN revisions r ON r.space_id=p_space AND r.map_id=p_map AND r.id=l.parent_revision
  WHERE l.depth<512
 )
 SELECT jsonb_build_object(
  'headRevision',h.head_revision,'generation',h.generation::text,
  'revisions',coalesce(jsonb_agg(jsonb_build_object(
   'revisionId',l.revision_id,'parentRevision',l.parent_revision,
   'publishedAt',to_char(l.published_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'mapSha256',CASE WHEN c.state='published' THEN c.digest ELSE NULL END
  ) ORDER BY l.depth) FILTER (WHERE l.depth<512),'[]'::jsonb),
  'truncated',count(*)>512
 ) INTO result
 FROM lineage l LEFT JOIN candidates c ON c.space_id=p_space AND c.map_id=p_map AND c.id=l.candidate_id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION ar_map.studio_revision_history(text,text,text) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
COMMIT;
