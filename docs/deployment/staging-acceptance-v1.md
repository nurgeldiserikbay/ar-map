# Staging acceptance gate v1 — operator evidence
Status: proposed, no live acceptance performed. Scope: ChatGPT-owned backend/operations; device and SDK acceptance separate. Historical CI evidence below; select and verify the exact release SHA before deployment. Use only synthetic data in isolated staging. Never put credentials, map bodies, actor identifiers or private URLs in evidence.

## Evidence manifest
For each run record UTC start/end, exact commit and immutable image digest, DB version and schema, host CPU/RAM, replica count and pool limits, gateway/collector versions, fixture map sizes, test tool version, redacted artifact references and operator sign-off. Each gate is PASS / FAIL / NOT RUN / BLOCKED with reason; missing evidence is NOT RUN. Repeat affected gates after changes to image, schema, ingress, roles, storage or limits. No percentage substitutes for a gate.

| Gate | Required evidence | Stop condition |
|---|---|---|
| A1 Build | Exact release SHA, required CI jobs, image scan and provenance | Missing/failed checks or unverified digest |
| A2 Isolation | Independent staging DB, issuer, storage and secrets; verified TLS; synthetic fixture; firewall and private identity/metrics | Any production route/data/credentials or public private endpoint |
| A3 Access | Two actors in separate projects, authorized read/write, negative cross-project and revoked-session tests through actual ingress; kids write rejection | Unauthorized read/write, leaked credential or bypass |
| A4 Runtime | Startup, readiness, actual gateway HTTPS smoke, CORS allow/deny, forwarded header spoof rejection, bounded body and deadline checks | Readiness false or security boundary failure |
| A5 Recovery | Isolated restore from synthetic pre-erasure backup; current authenticated denial ledger; quarantine; replay; revoked sessions rejected, erased maps absent, current ACL/consent reconciled | Missing fresh ledger, any resurrection, early release or external-copy uncertainty |
| A6 Load | Existing mixed-write E2E plus independent read-only v2 runs; offered/achieved rate, drops, status counts, latency, DB waits, RSS, CPU | Integrity/access failure, uncontrolled resource growth or generator saturation invalidates capacity claim |
| A7 Monitoring | Both private collectors scrape; rule tests; external availability probe; actual alert delivered to approved receiver and acknowledged | Missing scrape, alert delivery or exposed metrics |
| A8 Rollback | Approved same-schema image rollback under drained ingress; verify readiness and negative authorization afterward | Incompatible writes, failed rollback or traffic reopened automatically |
| A9 Soak | Approved sustained representative workload, periodic metrics, reconnects, resource trend and final integrity check | Unbounded growth, lost updates, unexplained errors |
| A10 Handoff | Named operator, incident runbook, approved cost and privacy/data residency review; game device acceptance tracked separately | No owner, unresolved legal/storage or device gate for public release |

## Execution order
1. Read cloud-staging-v1, staging-gateway-v1, staging-operations-v1, backup-restore-v1 and replica-erasure-v1. Confirm A1/A2 before provisioning fixtures. Use the existing staging scripts with trusted operator configuration; do not run CI fixtures on a live environment.
2. Run A3/A4, then A5 in a separate isolated recovery target. Record actual recovery time and backup age; do not infer guaranteed RTO/RPO. Never release a restored database with an incomplete/currently unverifiable denial ledger.
3. After exact code review, follow backend-load-v2: 10/25/50/100 scheduled requests/s, three 60-second runs per level (proposed), higher levels only with approval and resource headroom. Keep production guardrails; any test-only adjustments must be recorded and isolated. Separate overload behavior from sustainable load. Provisional review targets at an agreed offered rate: zero unexpected failures/drops, success p95 <= 500 ms, no sustained pool queue or increasing RSS; these are hypotheses, not SLOs. Deliberate 429/503 tests report separately. Read-only results cannot establish write/SSE capacity.
4. Follow staging-monitoring-v1 and external-monitoring-v1. Collector rules alone do not prove delivery. Do not use base-only release.sh with active overlay: drain ingress, stop collectors explicitly, execute approved base flow, recreate collectors and verify scrapes before reopening. Do not simulate an outage on production.
5. Run a proposed 60-minute synthetic soak at an independently measured safe rate; include separate reconnect and write correctness scenarios using existing supported fixture tools. If unavailable, mark those scenarios NOT RUN, do not silently substitute read-only traffic. Compare first/last stable windows, report trends, DB pressure and all failures. Longer and distributed testing is separate.
6. Record gate decisions. Keep staging private if any mandatory gate fails. No production deployment authorized by this document.

## Verified synthetic evidence (2026-12-15)
These are historical successful main CI runs, not live staging evidence or approval of a later release SHA. See [release tracker #186](https://github.com/nurgeldiserikbay/ar-map/issues/186).

| Gate | Synthetic evidence | Remaining live requirement |
|---|---|---|
| A1 | Scanned image archive/runtime workflow at 3cc61c532c880bc53b6069efca8382d10baac443, run [49528180081](https://github.com/nurgeldiserikbay/ar-map/actions/runs/49528180081) | Fresh exact-release scan, provenance review, residual vulnerabilities, private registry digest |
| A2/A4 | Compose TLS and gateway runtime [49567056001](https://github.com/nurgeldiserikbay/ar-map/actions/runs/49567056001) | Independent DB, trusted DNS/TLS, firewall, actual ingress policy tests |
| A5 | Recovery and denial ledger in deployment smoke [49590693005](https://github.com/nurgeldiserikbay/ar-map/actions/runs/49590693005) | Independent backup storage, current authenticated ledger, isolated restore and measured recovery |
| A7 | Both collectors [49570457424](https://github.com/nurgeldiserikbay/ar-map/actions/runs/49570457424); outage alert firing/clearing [49587813099](https://github.com/nurgeldiserikbay/ar-map/actions/runs/49587813099); external HTTPS probe [49596569270](https://github.com/nurgeldiserikbay/ar-map/actions/runs/49596569270) | Independent scheduler and actual acknowledged alert delivery; external probe is not DB readiness |
| A8 | Same-schema image rollback [49590693005](https://github.com/nurgeldiserikbay/ar-map/actions/runs/49590693005) | Approved actual image and data compatibility, drained ingress, negative authorization after rollback |

A1 partial; all actual staging A2–A10 NOT RUN. A3/A6/A9 require their own exact workload and evidence. Do not infer a production capacity or uptime guarantee from CI. No provider resources, real credentials, receivers or device acceptance established here.

## Owner decisions before provisioning
- Approved provider/account, region and privacy/data residency review; spending cap and responsibility for recurring costs.
- Dedicated staging host, isolated PostgreSQL 16, private registry, backup and denial-ledger storage; no real maps before acceptance.
- Domain, issuer public keys, independent monitoring scheduler and notification receiver; named operator and incident escalation.
- Exact candidate SHA, pilot scope, offered load and field-device acceptance criteria.

No secrets in git or chat. Until approved, do not provision billable resources or expose ingress. A local synthetic demo is not live acceptance.
