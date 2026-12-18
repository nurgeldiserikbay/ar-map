# Mapping Studio operator preview

Static browser workspace, separate from the developer control plane. No database credentials, third-party dependencies, analytics or persistent browser storage. Serve the directory from a trusted local or HTTPS static host, e.g. from the repository root:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory server/studio/ui
```

Open http://127.0.0.1:8765. Enter an explicitly trusted API origin, an issued short-lived actor bearer token and the space/map IDs. Configure that API's explicit CORS allowlist for the UI origin. Never paste a database password or developer-console operator token.

The Studio routes are currently disabled in production. This preview requires the opt-in task, upload and review adapters, the experimental database routines and reviewed grants in a disposable/staging environment. Pending candidate payload and quality endpoints and worker directory must all be enabled. Inspection fails closed if quality cannot be retrieved or bound to the verified bytes. No production activation is performed here.

Owner: page through eligible staff and select an assignee; list assignments for selected map with assignee IDs; create/cancel tasks. Worker: see own assignments. Independent reviewer/owner: load queue, download and SHA-256 verify candidate bytes, inspect rotatable orthographic 3D point cloud, top/front/side presets, zoom and XYZ extents, inspect separately labeled server-computed and device-reported quality (bound to verified map SHA-256), explicitly accept/reject. Publication is a separate confirmed CAS operation with expected revision/generation. Owner rollback uses a refreshed authenticated current head, a selected previous revision on the current lineage (or manually supplied known ancestor ID) and explicit CAS confirmation. Any rollback attempt or publication invalidates the loaded head, and a retry requires refresh. The actor's owner role and prior publication are enforced by the existing API. A successful digest or projection does not establish map quality or calibration.

Limitations: revision history excludes abandoned branches and shows at most 512 current-lineage revisions (including the head); a known older ancestor may be entered manually, no cross-map assignment listing or global actor discovery, no user sign-in/token issuance UI, no persistent offline queue, no surface or mesh reconstruction, no automated geometric approval. For an ambiguous mutation result, refresh authoritative state before retrying. Do not publish without an independent review. Disconnect clears credentials and preview from the page and aborts outstanding requests. Server policy is authoritative for every action.
