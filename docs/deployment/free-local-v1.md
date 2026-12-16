# Zero-cost local synthetic smoke
Run on Linux or Windows WSL2 with local Docker Engine / Docker Desktop integration, Bash, OpenSSL and Compose v2. Docker Desktop licensing depends on eligibility. From repository root:
```bash
AR_MAP_LOCAL_SYNTHETIC_ONLY=YES bash infra/local/smoke.sh
```
This is a disposable smoke, not an interactive phone demo. It creates an isolated randomly named Compose project, builds the server image, provisions a fresh PostgreSQL 16 with generated credentials and a temporary certificate, applies tracked migrations and signed-session policy, starts both restricted services, verifies readiness and both DB TLS sessions, and removes containers/volumes on exit. No host ports or external DB. Never use private maps or actual user data. The image remains in the local cache. No cloud charges are intended; local electricity, disk and downloads are not free resources. No Oracle/Neon compatibility or actual game connectivity is established. Next step is a separately reviewed persistent local development profile with authenticated game issuer and LAN HTTPS.

## Persistent synthetic local mode
On Linux/WSL2 (GNU stat, realpath, flock required), choose a dedicated absolute directory on the Linux filesystem, outside the repository, with owner-only mode 0700. Use the same directory for each invocation:
```bash
export AR_MAP_LOCAL_SYNTHETIC_ONLY=YES
export AR_MAP_LOCAL_STATE_DIR="$HOME/.armap-local-dev"
bash infra/local/smoke.sh start
bash infra/local/smoke.sh status
bash infra/local/smoke.sh stop
```
Start preserves the named DB volume and credentials, rotates the two-day synthetic DB certificate, reapplies tracked migrations and starts both services. Stop removes containers/networks but retains the volume. Do not delete the state directory or Docker volume if you need the synthetic data. No automatic startup on boot; run start again. No external ports, no game issuer private key, no real maps, no phone access yet. No backup guarantee. Docker administrators can read container environment. CI restart-test verifies a synthetic project row survives container removal and recreation; this is not end-to-end map persistence or real-device evidence. Never use this profile for production.

## Optional local HTTPS (synthetic only)
Set AR_MAP_LOCAL_HTTPS_BIND to the Docker host's exact private IPv4 address (RFC1918), or 127.0.0.1 for same-host testing. Run start with the existing state directory. Only TCP 18443 is published, with an IP SAN certificate. Use the printed CA file for explicit client trust; never disable certificate verification. The CA rotates at every start and expires after two days. Use a trusted private Wi-Fi and restrict the host firewall to the intended test device; never forward this port on the router. Docker Desktop/WSL2 networking and phone trust configuration require separate device testing. Identity, DB, health and metrics are not exposed. There is no issuer private key or valid game token in this profile yet, so it tests TLS and unauthenticated denial only. Do not use real maps. Curl is required for HTTPS mode. Unset AR_MAP_LOCAL_HTTPS_BIND and run start to return to isolated mode.

## Disposable authenticated map integration
The https-test mode also requires host Node.js. It generates a temporary Ed25519 signing key, keeps it outside all containers, uses Docker exec to reach the private identity loopback and creates three synthetic actors. The test obtains signed sessions, rejects replay, creates a space and map, uploads nine synthetic landmarks, reviews and publishes them, verifies bytes and SHA-256 through the HTTPS gateway, rejects an outsider and revokes the reader session. The test key and database are removed on exit. The persistent LAN start mode still has no signer or game token issuance endpoint. This is synthetic CI evidence only, not device, production or restart persistence evidence for maps.

The HTTPS integration now also removes and recreates DB, API, identity and gateway containers without deleting the DB volume. Fresh signed sessions must recover the exact published map bytes, revision and SHA-256; outsider and previously revoked sessions must remain denied. The temporary proof file contains only synthetic data and a revoked test token, is owner-only and is removed with the disposable state. This checks restart persistence, not backup restoration or device synchronization.

## Explicit operator sessions (synthetic only)
This optional mode supersedes the earlier no-signer limitation for persistent LAN start only when explicitly enabled. Set AR_MAP_LOCAL_OPERATOR_SESSIONS=YES, AR_MAP_LOCAL_SYNTHETIC_ONLY=YES, an exact AR_MAP_LOCAL_HTTPS_BIND and private AR_MAP_LOCAL_STATE_DIR. Start as before, then run on the host:
```bash
node infra/local/issue-session.mjs synthetic-owner "$AR_MAP_LOCAL_STATE_DIR/owner-session.json"
node infra/local/issue-session.mjs synthetic-reader "$AR_MAP_LOCAL_STATE_DIR/reader-session.json"
``
Only three fixed synthetic actors are supported. Files contain bearer credentials and expiry; do not commit, log, or share them publicly. Transfer only the intended token and public HTTPS CA to the intended test client through a private channel, never the signer. Identity remains private; no public issuance endpoint. CLI refuses existing output files. Server-defined expiry applies. Turning operator mode off and starting rotates away from its signer, but does not revoke already-issued tokens: revoke sessions via the API before disabling, and delete local token files. Physical client integration remains untested. This is not production identity or real-user enrollment.
