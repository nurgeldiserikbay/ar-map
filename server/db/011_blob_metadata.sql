BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
-- Authorization is identical to the full-body read; no unrestricted digest lookup.
CREATE FUNCTION published_blob_metadata(p_digest text,p_space text,p_map text)
RETURNS TABLE(revision_id text,generation bigint,digest text,bytes integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE s sessions%ROWTYPE; h maps%ROWTYPE;
BEGIN
 s:=anchor_session(p_digest,p_space,false);
 SELECT * INTO h FROM maps WHERE space_id=p_space AND id=p_map FOR SHARE;
 IF s.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'access denied' USING ERRCODE='42501'; END IF;
 IF h.head_revision IS NULL THEN RETURN; END IF;
 RETURN QUERY SELECT r.id,h.generation,c.digest,c.bytes
 FROM revisions r JOIN candidates c ON (c.space_id,c.map_id,c.id)=(r.space_id,r.map_id,r.candidate_id)
 JOIN candidate_payloads p ON (p.space_id,p.map_id,p.candidate_id)=(c.space_id,c.map_id,c.id)
 WHERE r.space_id=p_space AND r.map_id=p_map AND r.id=h.head_revision AND c.state='published';
END $$;
REVOKE ALL ON FUNCTION published_blob_metadata(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION published_blob_metadata(text,text,text) TO ar_map_api;
COMMIT;
