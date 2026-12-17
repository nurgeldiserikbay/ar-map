\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE ar_map_owner;
SET LOCAL search_path=ar_map,pg_catalog,pg_temp;
SELECT control_create_project('studio-recovery');
SELECT control_set_actor('studio-recovery','owner',false,true,true);
SELECT control_set_actor('studio-recovery','worker',false,true,true);
SELECT issue_session('studio-recovery','owner','recovery-owner',repeat('a',64),900);
SELECT issue_session('studio-recovery','worker','recovery-worker',repeat('b',64),900);
DO $$
DECLARE sid text; b bytea; m jsonb;
BEGIN
 FOREACH sid IN ARRAY ARRAY['retained-space','erased-space'] LOOP
  PERFORM create_space(repeat('a',64),sid,'home');
  PERFORM create_empty_map(repeat('a',64),sid,'map','frame');
  PERFORM set_space_member(repeat('a',64),sid,'worker','contributor');
  PERFORM studio_assign(repeat('a',64),sid,'map',sid||'-capture','worker','frame',NULL,0);
  PERFORM studio_assign(repeat('a',64),sid,'map',sid||'-open','worker','frame',NULL,0);
  b:=convert_to(jsonb_build_object('schema',1,'spaceId',sid,'mapId','map','frameId','frame','baseRevision',NULL,'convention','RH_Y_UP','producer','device','descriptorAlgorithm',NULL,'landmarks',jsonb_build_array(jsonb_build_object('id','p','position',jsonb_build_array(1,2,3),'descriptor',NULL,'observations',1)))::text,'UTF8');
  m:=jsonb_build_object('schema',1,'taskId',sid||'-capture','captureId','capture','spaceId',sid,'mapId','map','frameId','frame','baseRevision',NULL,'generation',0,'mapSha256',encode(sha256(b),'hex'),'platform','web','provider','marker','buildId','recovery-fixture','durationMs',1000,'quality',jsonb_build_object('frames',1,'trackingFrames',0,'landmarks',1,'coverage',NULL,'positionSigmaM',NULL,'calibrated',false));
  -- SQL-only fixture; placeholder semantic manifest digest is not an attestation.
  PERFORM studio_submit(repeat('b',64),sid,'map',sid||'-capture','capture',repeat('f',64),m,'candidate',b);
  PERFORM manage_review(repeat('a',64),sid,'map','candidate',true);
  PERFORM manage_publish(repeat('a',64),sid,'map','candidate',NULL,0,'revision');
 END LOOP;
END $$;
COMMIT;
