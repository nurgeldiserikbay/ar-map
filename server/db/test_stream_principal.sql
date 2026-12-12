\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=ar_map,pg_catalog;
INSERT INTO projects(id) VALUES('p'),('q');
INSERT INTO project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('p','a',false,true),('p','b',false,true),('q','a',false,true);
SET LOCAL ROLE ar_map_identity;
SELECT ar_map.issue_session('p','a','pa1',repeat('a',64),900);
SELECT ar_map.issue_session('p','a','pa2',repeat('b',64),900);
SELECT ar_map.issue_session('p','b','pb1',repeat('c',64),900);
SELECT ar_map.issue_session('q','a','qa1',repeat('d',64),900);
RESET ROLE;
SET LOCAL ROLE ar_map_api;
DO $$
DECLARE k1 text:=ar_map.stream_principal(repeat('a',64)); k2 text:=ar_map.stream_principal(repeat('b',64));
 k3 text:=ar_map.stream_principal(repeat('c',64)); k4 text:=ar_map.stream_principal(repeat('d',64));
BEGIN
 -- Two sessions of one actor share the key; another actor or the same actor id in another project do not.
 IF k1<>k2 THEN RAISE EXCEPTION 'sessions of one actor must share a principal';END IF;
 IF k1=k3 OR k1=k4 THEN RAISE EXCEPTION 'principal must separate actors and projects';END IF;
 IF k1 !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'principal must be opaque hex';END IF;
 BEGIN PERFORM ar_map.stream_principal(repeat('e',64));RAISE EXCEPTION 'unknown session';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.stream_principal('not-a-digest');RAISE EXCEPTION 'bad digest';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
-- Revoked session and revoked project are denied.
UPDATE sessions SET revoked_at=clock_timestamp() WHERE id='pa2';
UPDATE projects SET revoked_at=clock_timestamp() WHERE id='q';
SET LOCAL ROLE ar_map_api;
DO $$ BEGIN
 BEGIN PERFORM ar_map.stream_principal(repeat('b',64));RAISE EXCEPTION 'revoked session';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM ar_map.stream_principal(repeat('d',64));RAISE EXCEPTION 'revoked project';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
-- Only the API role may call it.
SET LOCAL ROLE ar_map_exchange;
DO $$ BEGIN BEGIN PERFORM ar_map.stream_principal(repeat('a',64));RAISE EXCEPTION 'exchange call';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END $$;
RESET ROLE;

-- P2-2: expired consumed assertions are purged by later exchanges; live ones are kept.
INSERT INTO consumed_assertions VALUES
 ('p','old-assertion-0001',clock_timestamp()-interval '1 hour'),
 ('p','old-assertion-0002',clock_timestamp()-interval '10 minutes'),
 ('p','recent-assertion-01',clock_timestamp()-interval '1 minute');
SET LOCAL ROLE ar_map_exchange;
SELECT ar_map.exchange_assertion('p','b','fresh-assertion-01',floor(extract(epoch FROM clock_timestamp()))::bigint+30,'pb2',repeat('f',64));
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM consumed_assertions WHERE assertion_id LIKE 'old-%') THEN RAISE EXCEPTION 'expired assertions not purged';END IF;
 IF NOT EXISTS(SELECT 1 FROM consumed_assertions WHERE assertion_id='recent-assertion-01') THEN RAISE EXCEPTION 'margin not kept';END IF;
 IF NOT EXISTS(SELECT 1 FROM consumed_assertions WHERE assertion_id='fresh-assertion-01') THEN RAISE EXCEPTION 'new assertion not recorded';END IF;
END $$;
-- Replay of the fresh assertion is still refused after the purge.
SET LOCAL ROLE ar_map_exchange;
DO $$ BEGIN
 BEGIN PERFORM ar_map.exchange_assertion('p','b','fresh-assertion-01',floor(extract(epoch FROM clock_timestamp()))::bigint+30,'pb3',repeat('9',64));RAISE EXCEPTION 'replay';EXCEPTION WHEN unique_violation THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN IF ar_map.runtime_schema_version()<>21 THEN RAISE EXCEPTION 'schema version';END IF;END $$;
ROLLBACK;
