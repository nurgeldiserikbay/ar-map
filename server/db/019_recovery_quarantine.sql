BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
CREATE TABLE recovery_state (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 held boolean NOT NULL DEFAULT false,
 replayed_at timestamptz,
 ledger_digest text CHECK(ledger_digest ~ '^[0-9a-f]{64}$')
);
INSERT INTO recovery_state(singleton) VALUES(true);
REVOKE ALL ON TABLE recovery_state FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
CREATE OR REPLACE FUNCTION runtime_schema_version() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ar_map,pg_temp AS $$
 SELECT CASE WHEN held THEN 0 ELSE 19 END FROM recovery_state WHERE singleton
$$;
-- All recovery functions are owner/admin only, not routine control operators.
CREATE FUNCTION recovery_enter() RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 UPDATE recovery_state SET held=true,replayed_at=NULL,ledger_digest=NULL WHERE singleton;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing recovery state'; END IF;
 UPDATE sessions SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
END $$;
CREATE FUNCTION recovery_denials() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,ar_map,pg_temp AS $$
 SELECT jsonb_build_object('schema',1,'capturedAt',statement_timestamp(),'spaces',coalesce(
 jsonb_agg(jsonb_build_object('id',s.id,'scope',s.scope,'revokedAt',s.revoked_at,'erased',e.space_id IS NOT NULL) ORDER BY s.id COLLATE "C"),'[]'::jsonb))
 FROM spaces s LEFT JOIN erased_spaces e ON e.space_id=s.id WHERE s.revoked_at IS NOT NULL
$$;
-- This is a trusted, complete, CURRENT denial snapshot, from outside the
-- restored backup. The database cannot prove source completeness or freshness.
CREATE FUNCTION recovery_replay(p_ledger jsonb,p_external_copies_cleared boolean) RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
DECLARE entry jsonb; sid text; sc text; ts timestamptz; erased boolean; plan jsonb; n integer:=0;
BEGIN
 PERFORM 1 FROM recovery_state WHERE singleton AND held FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'recovery not held' USING ERRCODE='42501'; END IF;
 IF p_ledger IS NULL OR jsonb_typeof(p_ledger)<>'object' OR p_ledger->'schema' IS DISTINCT FROM '1'::jsonb
 OR jsonb_typeof(p_ledger->'spaces') IS DISTINCT FROM 'array' OR jsonb_typeof(p_ledger->'capturedAt') IS DISTINCT FROM 'string'
 OR octet_length(p_ledger::text)>16777216 OR jsonb_array_length(p_ledger->'spaces')>100000
 THEN RAISE EXCEPTION 'invalid denial ledger' USING ERRCODE='22023'; END IF;
 IF (p_ledger->>'capturedAt')::timestamptz>clock_timestamp()+interval '60 seconds'
 THEN RAISE EXCEPTION 'future denial ledger' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_ledger->'spaces') v GROUP BY v->>'id' HAVING count(*)>1)
 THEN RAISE EXCEPTION 'duplicate denial' USING ERRCODE='22023'; END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(p_ledger->'spaces') LOOP
  sid:=entry->>'id';sc:=entry->>'scope';
  IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR jsonb_typeof(entry->'id') IS DISTINCT FROM 'string'
  OR sid IS NULL OR sid !~ '^[A-Za-z0-9_-]{1,80}$' OR sc IS NULL OR sc NOT IN('home','venue','street')
  OR jsonb_typeof(entry->'revokedAt') IS DISTINCT FROM 'string' OR jsonb_typeof(entry->'erased') IS DISTINCT FROM 'boolean'
  THEN RAISE EXCEPTION 'invalid denial entry' USING ERRCODE='22023'; END IF;
  ts:=(entry->>'revokedAt')::timestamptz;erased:=(entry->>'erased')::boolean;
  IF NOT isfinite(ts) OR ts>(p_ledger->>'capturedAt')::timestamptz THEN RAISE EXCEPTION 'invalid denial time' USING ERRCODE='22023'; END IF;
  INSERT INTO spaces(id,scope,revoked_at) VALUES(sid,sc,ts)
  ON CONFLICT(id) DO UPDATE SET revoked_at=least(spaces.revoked_at,excluded.revoked_at);
  IF erased THEN
   IF p_external_copies_cleared IS DISTINCT FROM true THEN RAISE EXCEPTION 'external copies not verified' USING ERRCODE='22023'; END IF;
   plan:=control_erasure_plan(sid);
   IF plan->>'state'<>'erased' THEN PERFORM control_erase_space(sid,plan->>'planDigest',true); END IF;
  END IF;
  n:=n+1;
 END LOOP;
 UPDATE recovery_state SET replayed_at=clock_timestamp(),ledger_digest=encode(sha256(convert_to(p_ledger::text,'UTF8')),'hex') WHERE singleton;
 RETURN n;
END $$;
-- Deliberately separate operation. Requires current policy/ACL reconciliation,
-- issuer key rotation and explicit maintenance approval. No automatic release.
CREATE FUNCTION recovery_release(p_ledger_digest text,p_policy_reviewed boolean) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ar_map,pg_temp AS $$
BEGIN
 IF p_policy_reviewed IS DISTINCT FROM true THEN RAISE EXCEPTION 'policy review required' USING ERRCODE='22023'; END IF;
 UPDATE recovery_state SET held=false WHERE singleton AND held AND replayed_at IS NOT NULL AND ledger_digest=p_ledger_digest;
 IF NOT FOUND THEN RAISE EXCEPTION 'recovery not verified' USING ERRCODE='22023'; END IF;
END $$;
REVOKE ALL ON FUNCTION recovery_enter(),recovery_denials(),recovery_replay(jsonb,boolean),recovery_release(text,boolean) FROM PUBLIC,ar_map_api,ar_map_identity,ar_map_exchange,ar_map_control;
COMMIT;
