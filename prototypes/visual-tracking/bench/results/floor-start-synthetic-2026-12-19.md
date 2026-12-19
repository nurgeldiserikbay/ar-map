# Markerless start (issue #318), SYNTHETIC, 2026-12-19

`npm run floorbench` in prototypes/visual-tracking. Scenarios: sim/floor-scenarios.ts (sweep ±0.3 m for ~4 s after 1 s still, then a circle r = 1.5 m around the spot, 20 s). Drift = where the thing placed at ready is drawn, cast onto the true floor with the true pose, vs where it was placed. Scale err = path lengths after ready vs truth. Not phones.

## Phone-like IMU: 25 Hz, noise ×2, offset 70 ms, 15 fps

`--seeds 3 --imu-rate 25 --imu-noise 2 --imu-offset 70 --fps 15`

| scenario | seed | ready, s | σ at ready, % | scale err, % | height err at ready, % | tilt at ready, ° | drift end / max, cm | lost frames | marker: scale err %, moved cm | hints (frames) |
|---|---|---|---|---|---|---|---|---|---|---|
| floor-1.3m | 1 | 3.3 | 2.2 | 0.0 | 0.3 | 0.50 | 0.1 / 0.7 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:6 |
| floor-1.3m | 2 | 4.3 | 1.9 | 4.1 | 1.3 | 2.32 | 0.3 / 2.5 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:21 |
| floor-1.3m | 3 | 3.3 | 1.1 | 1.6 | -0.5 | 1.00 | 0.3 / 0.8 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:6 |
| floor-1.0m | 1 | 3.3 | 2.3 | -1.4 | -0.8 | 0.50 | 0.2 / 0.9 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:6 |
| floor-1.0m | 2 | 4.3 | 1.9 | 3.1 | -0.0 | 2.17 | 0.4 / 2.9 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:21 |
| floor-1.0m | 3 | 3.3 | 1.2 | 0.1 | -2.9 | 1.12 | 0.1 / 0.8 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:6 |
| floor-1.5m-room | 1 | 3.3 | 2.3 | -0.1 | -0.0 | 0.49 | 0.0 / 0.4 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:6 |
| floor-1.5m-room | 2 | 4.3 | 1.8 | 4.2 | 1.2 | 2.40 | 0.4 / 2.1 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:21 |
| floor-1.5m-room | 3 | 3.3 | 1.1 | 1.3 | -0.6 | 0.95 | 0.1 / 0.5 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:6 |
| floor-small-sweep | 1 | 4.3 | 2.5 | 0.6 | 0.5 | 0.49 | 0.1 / 0.5 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:60 |
| floor-small-sweep | 2 | 6.5 | 2.4 | 4.7 | 4.5 | 2.35 | 0.7 / 1.1 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:66 keep-moving:27 |
| floor-small-sweep | 3 | 3.3 | 1.5 | 1.4 | -0.7 | 1.02 | 0.1 / 0.8 | 0 | —, — | no-motion-sensors:2 hold-steady:2 move-sideways:45 |
| floor-marker-check | 1 | 3.3 | 2.2 | 0.2 | 0.5 | 0.50 | 0.2 / 0.8 | 0 | -0.3, 0.9 | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:6 |
| floor-marker-check | 2 | 4.3 | 1.9 | 4.2 | 1.4 | 2.31 | 0.3 / 2.2 | 0 | -4.1, 1.1 | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:21 |
| floor-marker-check | 3 | 3.3 | 1.1 | 1.7 | -0.4 | 1.01 | 0.3 / 0.8 | 0 | -1.8, 1.1 | no-motion-sensors:2 hold-steady:2 move-sideways:39 keep-moving:6 |
| floor-marker-scale | 1 | 0.6 | 1.0 | -0.0 | -0.2 | 0.49 | 0.1 / 0.5 | 0 | -0.1, 0.9 | no-motion-sensors:2 hold-steady:2 move-sideways:5 |
| floor-marker-scale | 2 | 0.6 | 1.0 | 1.0 | -3.2 | 2.33 | 0.3 / 0.7 | 0 | -0.9, 1.0 | no-motion-sensors:2 hold-steady:2 move-sideways:5 |
| floor-marker-scale | 3 | 0.6 | 1.0 | 0.5 | -1.9 | 1.02 | 0.3 / 0.7 | 0 | -0.5, 1.0 | no-motion-sensors:2 hold-steady:2 move-sideways:5 |
| floor-plain | 1 | — | — | — | — | — | — / — | 0 | —, — | no-motion-sensors:2 hold-steady:4 low-texture:388 |
| floor-plain | 2 | — | — | — | — | — | — / — | 0 | —, — | no-motion-sensors:2 hold-steady:5 low-texture:387 |
| floor-plain | 3 | — | — | — | — | — | — / — | 0 | —, — | no-motion-sensors:2 hold-steady:5 low-texture:387 |

## Default simulated IMU: 60 Hz, offset 30 ms, 20 fps

`--seeds 3`

| scenario | seed | ready, s | σ at ready, % | scale err, % | height err at ready, % | tilt at ready, ° | drift end / max, cm | lost frames | marker: scale err %, moved cm | hints (frames) |
|---|---|---|---|---|---|---|---|---|---|---|
| floor-1.3m | 1 | 3.0 | 1.0 | 1.3 | 0.2 | 0.39 | 0.1 / 0.2 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-1.3m | 2 | 3.0 | 1.2 | 2.2 | 0.2 | 1.32 | 0.1 / 0.4 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-1.3m | 3 | 3.0 | 0.8 | 2.6 | 0.5 | 0.89 | 0.2 / 0.6 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-1.0m | 1 | 3.0 | 1.1 | 0.9 | -0.2 | 0.33 | 0.2 / 0.3 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-1.0m | 2 | 3.0 | 1.2 | 2.4 | 0.2 | 1.23 | 0.1 / 0.7 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-1.0m | 3 | 3.0 | 0.9 | 0.7 | -1.8 | 0.96 | 0.1 / 0.5 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-1.5m-room | 1 | 3.0 | 1.0 | 1.0 | 0.1 | 0.41 | 0.1 / 0.3 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-1.5m-room | 2 | 3.0 | 1.4 | 1.8 | -0.1 | 1.38 | 0.1 / 0.4 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-1.5m-room | 3 | 3.0 | 0.7 | 2.3 | 0.4 | 0.87 | 0.1 / 0.5 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-small-sweep | 1 | 3.0 | 1.6 | 1.1 | 0.4 | 0.37 | 0.0 / 0.5 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:57 |
| floor-small-sweep | 2 | 3.0 | 0.8 | 2.8 | 0.8 | 1.33 | 0.2 / 0.5 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:57 |
| floor-small-sweep | 3 | 3.0 | 0.6 | 3.0 | 1.2 | 0.89 | 0.1 / 0.8 | 0 | —, — | no-motion-sensors:1 hold-steady:1 move-sideways:57 |
| floor-marker-check | 1 | 3.0 | 1.0 | 1.1 | -0.0 | 0.39 | 0.1 / 0.2 | 0 | -1.0, 0.4 | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-marker-check | 2 | 3.0 | 1.2 | 2.1 | 0.1 | 1.32 | 0.3 / 0.9 | 0 | -2.1, 0.8 | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-marker-check | 3 | 3.0 | 0.8 | 2.5 | 0.4 | 0.89 | 0.4 / 0.8 | 0 | -2.6, 1.0 | no-motion-sensors:1 hold-steady:1 move-sideways:51 keep-moving:6 |
| floor-marker-scale | 1 | 0.3 | 1.0 | 0.4 | -0.7 | 0.38 | 0.0 / 0.2 | 0 | -0.2, 0.4 | no-motion-sensors:1 hold-steady:1 move-sideways:5 |
| floor-marker-scale | 2 | 0.3 | 1.0 | 0.7 | -1.5 | 1.33 | 0.3 / 0.7 | 0 | -0.6, 0.7 | no-motion-sensors:1 hold-steady:1 move-sideways:5 |
| floor-marker-scale | 3 | 0.3 | 1.0 | 0.4 | -1.6 | 0.90 | 0.4 / 1.0 | 0 | -0.5, 1.0 | no-motion-sensors:1 hold-steady:1 move-sideways:5 |
| floor-plain | 1 | — | — | — | — | — | — / — | 0 | —, — | no-motion-sensors:1 hold-steady:4 low-texture:520 |
| floor-plain | 2 | — | — | — | — | — | — / — | 0 | —, — | no-motion-sensors:1 hold-steady:5 low-texture:519 |
| floor-plain | 3 | — | — | — | — | — | — / — | 0 | —, — | no-motion-sensors:1 hold-steady:5 low-texture:519 |
