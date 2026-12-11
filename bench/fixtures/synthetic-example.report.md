# Bench report

> **SYNTHETIC DATA.** This report was produced from generated records to test the analyzer. It is not a measurement.

Generated 2026-12-11T00:00:00.000Z. Runs: 2.

Distributions are p50 / p95 / max (n). Percentiles use the nearest-rank method; `*` marks p95 with n < 20, which is just the worst sample. Thresholds are hypotheses (docs/collaboration.md).

## Relocalization and anchor accuracy

### SYNTHETIC-DEVICE-A · reference-points-2pt · light: normal · app-restart

- Relocalization: 25/30 (83%, 95% CI 66%–93%)
- Time to relocalize: 3174 ms / 4654 ms / 4934 ms (n=25)
- Failures: tracking-lost × 5
- Error, xr-tap: horizontal 2.6 cm / 4.7 cm / 5.4 cm (n=25)
  - |vertical| 0.5 cm / 1.1 cm / 1.1 cm (n=25)
  - 3D 2.7 cm / 4.7 cm / 5.4 cm (n=25)
  - at 0-1 m from origin: 2.7 cm / 3.1 cm* / 3.1 cm (n=4)
  - at 1-2 m from origin: 2.6 cm / 5.4 cm* / 5.4 cm (n=10)
  - at 2-4 m from origin: 1.7 cm / 4.7 cm* / 4.7 cm (n=11)

| Gate (hypothesis) | Status | Detail |
| --- | --- | --- |
| horizontal p95 | pass | 4.7 cm (xr-tap) vs ≤ 10.0 cm |
| success rate | fail | 25/30, 95% CI [66%, 93%] vs lower bound ≥ 90% |
| time to relocalize p95 | pass | 4654 ms vs ≤ 10000 ms |

### SYNTHETIC-DEVICE-B · reference-points-2pt · light: normal · app-restart

- Relocalization: 8/12 (67%, 95% CI 39%–86%)
- Time to relocalize: 2940 ms / 4516 ms* / 4516 ms (n=8)
- Failures: tracking-lost × 4
- Error, xr-tap: horizontal 5.8 cm / 12.0 cm* / 12.0 cm (n=8)
  - |vertical| 0.6 cm / 3.0 cm* / 3.0 cm (n=8)
  - 3D 5.9 cm / 12.4 cm* / 12.4 cm (n=8)
  - at 0-1 m from origin: 10.2 cm / 10.2 cm* / 10.2 cm (n=1)
  - at 1-2 m from origin: 5.8 cm / 12.0 cm* / 12.0 cm (n=4)
  - at 2-4 m from origin: 5.3 cm / 9.5 cm* / 9.5 cm (n=3)

| Gate (hypothesis) | Status | Detail |
| --- | --- | --- |
| horizontal p95 | insufficient-data | n=8 (xr-tap) < 20 |
| success rate | insufficient-data | 8/12, 95% CI [39%, 86%] vs lower bound ≥ 90% |
| time to relocalize p95 | insufficient-data | n=8 < 20 |

## Warnings

- SYNTHETIC-DEVICE-A | reference-points-2pt | normal | app-restart: only xr-tap errors; they depend on the platform's own tracking. Add ruler measurements for an SDK-independent reference.
- SYNTHETIC-DEVICE-B | reference-points-2pt | normal | app-restart: only xr-tap errors; they depend on the platform's own tracking. Add ruler measurements for an SDK-independent reference.

