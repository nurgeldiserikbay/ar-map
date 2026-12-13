\set ON_ERROR_STOP on
-- Disposable CI only.
INSERT INTO ar_map.projects(id) VALUES('conditional-load-e2e');
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('conditional-load-e2e','conditional-owner',false,true),('conditional-load-e2e','conditional-outsider',false,true);
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) SELECT 'conditional-load-e2e','conditional-player-'||i,false,true FROM generate_series(0,23) i;
