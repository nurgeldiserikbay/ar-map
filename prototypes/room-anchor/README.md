# room-anchor — P0-02 prototype

Create, persist and re-find an anchor in one room with WebXR on Android Chrome, and record bench data (P0-04 format).
Design, conventions and limitations: [docs/p0-02-room-anchor-prototype.md](../../docs/p0-02-room-anchor-prototype.md).

Marker detection and geometry live in [`../marker-core`](../marker-core): run `npm ci` there first.

```
(cd ../marker-core && npm ci)
npm ci
npm run dev          # phone over USB: adb reverse tcp:5173 tcp:5173 → http://localhost:5173
npm run dev:https    # or over Wi-Fi with a self-signed certificate
npm test
npm run build
```
