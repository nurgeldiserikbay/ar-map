\set ON_ERROR_STOP on
-- Disposable CI only. Deliberate overlap in actor IDs across projects.
INSERT INTO ar_map.projects(id) SELECT 'multi-load-'||g FROM generate_series(0,3) g;
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) SELECT 'multi-load-'||g,'owner',false,true FROM generate_series(0,3) g;
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) SELECT 'multi-load-'||g,'player-'||i,false,true FROM generate_series(0,3) g CROSS JOIN generate_series(0,11) i;
