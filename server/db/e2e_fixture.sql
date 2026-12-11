\set ON_ERROR_STOP on
-- Ephemeral CI database only. Never apply to production.
CREATE ROLE ar_map_api_test LOGIN PASSWORD 'ci-api-only-password';
CREATE ROLE ar_map_identity_test LOGIN PASSWORD 'ci-identity-only-password';
GRANT ar_map_api TO ar_map_api_test;
GRANT ar_map_identity TO ar_map_identity_test;
INSERT INTO ar_map.projects(id) VALUES('e2e');
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent)
 VALUES('e2e','owner',false,true),('e2e','player',false,true);

INSERT INTO ar_map.resource_quotas(kind,scope_id,used,max_units) VALUES('project_spaces','e2e',0,2);

INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('e2e','limited',false,true);
INSERT INTO ar_map.request_windows VALUES('e2e','limited','upload',floor(extract(epoch FROM clock_timestamp())/60)::bigint+1,5);

CREATE ROLE ar_map_exchange_test LOGIN PASSWORD 'ci-exchange-only-password';
GRANT ar_map_exchange TO ar_map_exchange_test;
INSERT INTO ar_map.projects(id) VALUES('exchange-e2e');
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('exchange-e2e','actor',false,true);
