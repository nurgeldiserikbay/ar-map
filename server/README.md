# AR Map server runtime (development)
Node 26 (LTS), PostgreSQL 16. Apply numbered SQL migrations 001–021 in order (server/deploy/migrate.sh) as trusted database administrator. Provision project and actor policies through trusted administration; do not use CI fixtures in production. Separate database login roles granted ar_map_api and ar_map_exchange respectively, not owner. ar_map_identity is legacy development-only; staging requires the signed-session deployment policy. API process uses only ar_map_api. Startup verifies expected role, rejects elevated/owner/identity role or direct session table privileges. This is a startup guard, not a complete role audit. Database URL must contain credentials and no query options. Remote PostgreSQL uses certificate-verified TLS; local loopback uses unencrypted development connection. The process listens on loopback by default; nonloopback requires explicit TRUST_TLS_PROXY=1 and actual external TLS termination/firewall. Identity exchange is a separate restricted service.
Run from server/: npm ci --ignore-scripts, set DATABASE_URL via secret manager, npm start. PORT default 8080. Pool max 8, connection deadline 3s, statement 5s, lock 3s, query 6.5s; HTTP request limits remain. SIGTERM/SIGINT close HTTP and pool with 12s hard deadline. /healthz liveness and /readyz database/schema readiness.
CI applies SQL migrations and uses real distinct restricted logins, creates space/map, submits and publishes map, reads exact bytes, creates anchor through shared SDK transport, concurrent conflicting edit, change feed, deletes anchor and revokes session. This is an isolated development integration test, not a production load or mobile test. Dependencies and lockfile are tracked; CI checks supply chain security. Deployment, backup/restore, explicit-origin CORS and monitoring tooling exist, but live provider configuration, edge rate limiting and actual acceptance remain unverified. See docs/deployment/staging-acceptance-v1.md.

Optional development-only MAP_BLOB_CACHE_DIR enables verified published-map file cache; see docs/contracts/blob-storage-v1.md. Disabled by default; do not enable before retention and replica-erasure acceptance.

Resource budgets: see docs/contracts/resource-quotas-v1.md. HTTP 429 QUOTA_EXCEEDED requires operator action or available capacity, not rapid retry.

Runtime enables request admission: peer limit MAP_PEER_LIMIT (default 600/min), shared actor read/write/upload windows, bounded connections. See docs/contracts/request-limits-v1.md; configure a trusted edge limiter for reverse-proxy deployments.

Optional private S3-compatible replica: set MAP_S3_BUCKET and MAP_S3_REGION (for R2-like providers usually auto), optional MAP_S3_ENDPOINT (HTTPS origin only), MAP_S3_TIMEOUT_MS default 3000. Use the AWS SDK default credential chain, preferably workload identity. Mutually exclusive with MAP_BLOB_CACHE_DIR. Do not enable on private production data before provider lifecycle and privacy purge are verified. See docs/contracts/s3-storage-v1.md. No vendor account or bucket provisioned.

Trusted project provisioning uses a separate ar_map_control login. See docs/contracts/project-control-v1.md. No public registration endpoint yet.

Internal verified game-server identity exchange: see docs/contracts/identity-exchange-v1.md. Requires trusted Ed25519 issuer configuration and separate ar_map_exchange login; separate server-to-server listener.

Revoked-space operator erasure: docs/contracts/space-erasure-v1.md. Maintenance only; drain every storage writer and verify external deletion before DB finalization. Not a public endpoint.

Separate identity process: npm run start:identity, with IDENTITY_DATABASE_URL and IDENTITY_ISSUERS_JSON. See docs/contracts/identity-http-v1.md. Do not expose directly to Internet before ingress and retention checks.

Persistent spatial notifications: authenticated fetch SSE /stream (see docs/contracts/spatial-stream-v1.md), separate bounded stream slots, 2s DB polling, 25s connection. Not game-motion transport.

Server merge: POST /merges, reviewer GET /merges/{candidateId}; see docs/contracts/server-map-merge-v1.md.

Optional loopback Prometheus metrics: MAP_METRICS_PORT=9091 for API, IDENTITY_METRICS_PORT=9092 for identity. See docs/contracts/observability-v1.md. Do not expose metrics publicly.

CI-only backend load baseline: npm run test:load, explicit AR_MAP_LOAD_TEST=1 and disposable local fixture. See docs/testing/backend-load-v1.md. No production capacity claim.

Operator-only replica erasure helpers: see docs/contracts/replica-erasure-v1.md. They require drained writers and verified provider support; do not automatically finalize DB deletion.

Staging image, tracked migrations and readiness: docs/contracts/deployment-runtime-v1.md. Deployment CI uses disposable PostgreSQL and nonroot containers; no production provider configured.

Isolated logical backup and recovery: docs/contracts/backup-restore-v1.md. Restore quarantine and current independent denial replay before manual policy review/release.

Experimental Studio runtime opt-in: `MAP_STUDIO_ENABLED` absent or `0` leaves routes disabled. `1` requires `MAP_FORBID_DIRECT_ISSUANCE=1` and successful Studio privilege preflight before listening. No automatic SQL grants or schema installation. Do not set this flag on production until tracked migration and operator acceptance are approved. See `studio/runtime-preflight.md`.
