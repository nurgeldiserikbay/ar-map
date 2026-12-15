# First launch — private staging, then limited game pilot
Status: no live acceptance performed. This checklist is an execution order, not a waiver of staging-acceptance-v1.md or release approval. Do not expose public ingress or collect real private maps before all applicable gates pass.

## Operator inputs (outside git)
- Dedicated staging host with Docker Compose v2, Node and curl; independent PostgreSQL 16 staging cluster with verified TLS; separate migration/admin, API and exchange logins.
- Private image registry and immutable scanned image digest; staging DNS/TLS ingress and game backend identity issuer public keys. Private signing keys remain in the game backend.
- Approved synthetic fixtures, alert receiver, backup destination and denial ledger. Never paste credentials in issues, chat or committed env files.

## First boot
1. Select exact main release SHA and confirm required CI/security jobs. Build from root with docker build -f server/Dockerfile; scan and privately publish under approved policy. Record immutable registry digest.
2. Provision independent staging DB; apply server/deploy/migrate.sh using trusted administrator. Install server/deploy/install-signed-session-policy.sql and provision restricted API/exchange logins. Do not run CI fixtures. Configure game project/actors via control role; revoke legacy issuer access.
3. Export reviewed values from a secret manager according to infra/staging/env.example. Run node --test infra/staging/check.test.mjs, bash infra/staging/start.sh and bash infra/staging/smoke.sh. Keep services loopback-only; don't expose identity/metrics to browser or Internet.
4. Configure approved HTTPS gateway (staging-gateway-v1.md), preferably same-origin game BFF for first pilot. Verify edge rate limits, CORS if needed, actual source IP handling and no caching of private responses. Do not assume setting environment variables on host injects them into Compose.
5. Execute A1–A10 in staging-acceptance-v1.md, including recovery, load, monitoring and rollback. Keep private until accepted. Start cache disabled, no public sharing, no cross-project spaces, no automatic map publishing. Manual quarantine/review is not attestation; strict origin policy requires an independent verifier and is not ready merely by installing SQL.

## Game pilot
Claude owns game adapters and tracking; owner performs Galaxy A51 and Redmi Note 13 Pro field checks and supplies Unity CI credentials if needed. Verify permission denial, unsupported AR fallback, lost/reacquired tracking, room/anchor persistence, second player, revoked access and outdoor turn. Record measured accuracy, latency/FPS, device/OS, build SHA and failures; synthetic success is not field evidence. No new public launch before actual device and staging acceptance. Pilot scope/traffic/cost approved by owner; no capacity claim based on CI.

## Current status
Core server, staging templates and CI tests exist; provider resources, live endpoint, actual A1–A10 evidence, game integrations and device acceptance are not established by this document. A restricted local demo may be used without cloud persistence; do not confuse it with a production release. See staging-acceptance-v1.md for mandatory stop conditions.

## Scanned image handoff (manual CI dispatch)
Run Server supply chain security on main, record exact commit and run ID, and require both dependency and image jobs plus applicable release gates to pass. The image job exports the same scanned image as a compressed Docker archive with image ID, commit, Trivy report, SBOM and SHA256SUMS. Artifact retention is seven days. Download only from the trusted matching run; verify `sha256sum -c SHA256SUMS` and commit, then `docker load -i armap-server.tar.gz` and compare `docker image inspect armap:scan --format '{{.Id}}'` with image-id.txt. Checksums detect corruption, not a malicious artifact producer. Review full scan, including unfixed findings. This is a Linux runner architecture build, not a multi-arch release. With an approved private registry, tag and push those exact loaded bytes; independently record registry manifest digest and verify pulled image ID. Local image ID and archive checksum are not registry manifest digests. Do not deploy using a mutable tag. No automatic registry publication or live deployment; other acceptance gates remain mandatory.
