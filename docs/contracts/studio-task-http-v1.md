# Studio task HTTP API (proposed, disabled by default)
All paths under /v1/spaces/{spaceId}/maps/{mapId}/studio. Authenticated Bearer session; current project and actor inferred from session, not client data. Uses normal read/write admission and shared HTTP limits. Routes remain disabled until guarded adapter, migration and runtime privileges are explicitly enabled.

- GET /tasks: caller's assignments only, 200 {"tasks":[...]}, at most 256. Each task contains taskId, spaceId, mapId, frameId, baseRevision (nullable), generation (safe integer), status and candidateId (nullable).
- POST /tasks: owner only. JSON exactly {"taskId":"t","assigneeId":"worker","frameId":"f","baseRevision":null,"generation":0}, 4096-byte maximum. 201 {"taskId":"t","status":"assigned"}. Caller supplies stable taskId; duplicate task ID returns 409, not a replay receipt. Do not create another ID automatically on an ambiguous response.
- DELETE /tasks/{taskId}: owner only; 200 {"taskId":"t","status":"cancelled","changed":true}; repeated cancellation returns changed:false; submitted task cannot be cancelled.
- GET /assignments: owner only, same map-scoped response and 256-task bound as /tasks, with `assigneeId` per row. All task states included. Non-owner access denied; no staff directory or raw manifest. Existing /tasks and /review-queue responses unchanged.
- GET /review-queue: reviewer/owner only; same response shape as GET /tasks, only other employees' quarantined candidates. Does not expose raw manifests or staff identifiers.
- Status: assigned, cancelled, stale, quarantined, accepted, rejected, published. Candidate ID appears only for candidate states. Existing map review/publish APIs remain authoritative; no automatic approval or calibrated quality claim.
- 401 missing bearer, 403 denied, 409 conflict, 429 quota/admission, 503 unavailable/integrity. No runtime activation in this PR. SQL read model is provided by #264; client integration must await both and actual deployment.
