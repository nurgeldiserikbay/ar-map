\set ON_ERROR_STOP on
-- Disposable CI only.
INSERT INTO ar_map.projects(id) VALUES('process-load-e2e');
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('process-load-e2e','process-owner',false,true);
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) SELECT 'process-load-e2e','process-player-'||i,false,true FROM generate_series(0,47) i;
