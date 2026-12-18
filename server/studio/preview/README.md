# Local Mapping Studio preview (disposable)
Requires Docker, Node 22+ (26 recommended), npm, Bash and PostgreSQL client (psql). On Windows use WSL2 with Docker integration. No remote provider or existing database credentials needed. Run from repository root:
```bash
bash server/studio/preview/start.sh
```
The launcher installs locked server dependencies, creates a fresh loopback-only PostgreSQL 16 container with random credentials and port, applies existing numbered migrations and experimental Studio SQL, creates a restricted API login and three short-lived actor sessions, serves the Studio UI and guarded API on random local ports. It prints the local URLs, map/space IDs and temporary tokens in the terminal. Do not share the tokens; valid for 15 minutes. Restart for a fresh session. Ctrl+C removes the database container and its anonymous volume; no durable data. If forcibly killed, inspect/remove the orphan Docker container manually. Docker image download and npm installation require network access.

Use the printed UI URL, API origin, space/map IDs and owner token to list staff and assignments. Use reviewer token to inspect the explicitly fabricated sample, or worker token for own assignments. The sample is not an actual device capture or evidence of calibrated accuracy; it uses the device-format contract for testing only. The preview never auto-publishes. A real independent review and explicit owner publish are separate steps.

Smoke mode:
```bash
AR_MAP_PREVIEW_SMOKE=1 bash server/studio/preview/start.sh
```
Checks restricted runtime role, owner staff directory, role denial, upload, verified bytes, quality summary, static assets, review, publication and exact published digest; exits and deletes the container. Does not print session tokens. CI uses the same launcher. This is not a browser automation or physical-device acceptance test.

Do not expose ports publicly or use this launcher with actual private scans. No production migration, readiness version update, signed identity rollout or managed provider activation here. No changes to existing runtime or production grants. Production acceptance still requires tracked migration, privilege/erasure/backup review, calibrated field measurements and independent staging sign-off.

## Browser acceptance
The separate Chromium test uses Python Playwright 1.66.0 in an isolated virtual environment. Install it and its browser, then run `AR_MAP_PREVIEW_BROWSER=1 bash server/studio/preview/start.sh` with that environment on PATH. CI runs both modes on fresh databases. Browser test checks owner staff selection and assignment, worker access denial, reviewer inspection and metrics, view controls, narrow viewport, independent acceptance, owner publication and cancellation, second fabricated capture and publication, reviewer history and rollback denial, selection from the owner-only current revision lineage, owner rollback with current head CAS and refreshed generation and exclusion of abandoned revisions, credential clearing and absence of browser storage. Tokens are passed through child stdin, never logs or traces. Final restored original bytes are checked by the Node harness. No actual phone or camera capture is tested.

### Standard API process acceptance

`AR_MAP_PREVIEW_PROCESS=1 bash server/studio/preview/start.sh` exercises the actual `server/src/main.mjs` entrypoint with a fresh disposable PostgreSQL instance. It checks default/explicit disable, invalid flags, missing signed-session policy, activation, privilege removal and reactivation, and the existing map route. It does not use real deployment credentials or prove production ingress/device acceptance.
