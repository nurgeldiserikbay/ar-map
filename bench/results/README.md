# Bench results

Real device measurements only. One folder per session:

```
results/<YYYY-MM-DD>-<device-model>-<method>/
  raw.jsonl     exported from the prototype, unedited
  report.md     npm run analyze -- results/.../raw.jsonl --md results/.../report.md
  notes.md      setup: mark layout, distances measured with tape, lighting, anything unusual
```

Do not commit images, geolocation, names or anything that identifies a home or a person. The analyzer rejects unknown fields, but `notes` text is free-form: keep it to conditions. Synthetic data lives in `../fixtures/` and must never be placed here.
