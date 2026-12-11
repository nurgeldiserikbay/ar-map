# bench — P0-04 measurement bench

Record schema (JSONL, v1), strict validator and analyzer for positioning runs. Method-independent.
Protocol and metrics: [docs/p0-04-measurement-bench.md](../docs/p0-04-measurement-bench.md).

```
npm ci
npm test
npm run analyze -- <raw.jsonl> [--md report.md] [--json report.json]
npm run example      # regenerates fixtures/synthetic-example.* (SYNTHETIC, analyzer self-test only)
```
