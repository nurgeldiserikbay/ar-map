\set ON_ERROR_STOP on
-- Only for disposable CI DB after e2e_fixture.sql. Never deploy.
INSERT INTO ar_map.projects(id) VALUES('expanded-load-e2e');
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) VALUES('expanded-load-e2e','expanded-owner',false,true);
INSERT INTO ar_map.project_actors(project_id,actor_id,child_mode,adult_write_consent) SELECT 'expanded-load-e2e','expanded-player-'||i,false,true FROM generate_series(0,23) i;
