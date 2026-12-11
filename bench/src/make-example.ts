/** Writes fixtures/synthetic-example.jsonl and its report. SYNTHETIC: format demo and analyzer self-test only. */
import { writeFileSync } from 'node:fs';
import { analyze, toMarkdown } from './analyze.ts';
import { generateSynthetic, toJsonl } from './synthetic.ts';

const recs = [
  ...generateSynthetic({ seed: 1, runId: 'synthetic-a', device: 'SYNTHETIC-DEVICE-A', attempts: 30, failureRate: 0.05, sigmaM: 0.02 }),
  ...generateSynthetic({ seed: 2, runId: 'synthetic-b', device: 'SYNTHETIC-DEVICE-B', attempts: 12, failureRate: 0.2, sigmaM: 0.05 }),
];
writeFileSync(new URL('../fixtures/synthetic-example.jsonl', import.meta.url), toJsonl(recs));
const md = toMarkdown(analyze(recs, { allowSynthetic: true, now: new Date('2026-12-11T00:00:00Z') }));
writeFileSync(new URL('../fixtures/synthetic-example.report.md', import.meta.url), md + '\n');
console.log(md);
