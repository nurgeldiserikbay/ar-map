# Mapping Studio operator preview

Static browser workspace, separate from the developer control plane. No database credentials, third-party dependencies, analytics or persistent browser storage. Serve the directory from a trusted local or HTTPS static host, e.g. from the repository root:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory server/studio/ui
```

Open http://127.0.0.1:8765. Enter an explicitly trusted API origin, an issued short-lived actor bearer token and the space/map IDs. Configure that API's explicit CORS allowlist for the UI origin. Never paste a database password or developer-console operator token.

The Studio routes are currently disabled in production. This preview requires the opt-in task, upload and review adapters, the experimental database routines and reviewed grants in a disposable/staging environment. Pending candidate payload endpoint is supplied by #268. No production activation is performed here.

Owner: list assignments for selected map with assignee IDs; create/cancel tasks. Worker: see own assignments. Independent reviewer/owner: load queue, download and SHA-256 verify candidate bytes, inspect rotatable orthographic 3D point cloud, top/front/side presets, zoom and XYZ extents, explicitly accept/reject. Publication is a separate confirmed CAS operation with expected revision/generation. A successful digest or projection does not establish map quality or calibration.

Limitations: no cross-map assignment listing or actor discovery (no such API yet), no user sign-in/token issuance UI, no persistent offline queue, no surface or mesh reconstruction, no automated geometric approval. For an ambiguous mutation result, refresh authoritative state before retrying. Do not publish without an independent review. Disconnect clears credentials and preview from the page and aborts outstanding requests. Server policy is authoritative for every action.
