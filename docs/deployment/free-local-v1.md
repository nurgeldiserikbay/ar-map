# Zero-cost local synthetic smoke
Run on Linux or Windows WSL2 with local Docker Engine / Docker Desktop integration, Bash, OpenSSL and Compose v2. Docker Desktop licensing depends on eligibility. From repository root:
```bash
AR_MAP_LOCAL_SYNTHETIC_ONLY=YES bash infra/local/smoke.sh
```
This is a disposable smoke, not an interactive phone demo. It creates an isolated randomly named Compose project, builds the server image, provisions a fresh PostgreSQL 16 with generated credentials and a temporary certificate, applies tracked migrations and signed-session policy, starts both restricted services, verifies readiness and both DB TLS sessions, and removes containers/volumes on exit. No host ports or external DB. Never use private maps or actual user data. The image remains in the local cache. No cloud charges are intended; local electricity, disk and downloads are not free resources. No Oracle/Neon compatibility or actual game connectivity is established. Next step is a separately reviewed persistent local development profile with authenticated game issuer and LAN HTTPS.
