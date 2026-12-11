#!/usr/bin/env node
/**
 * Usage: npm run analyze -- <file.jsonl> [more.jsonl ...] [--json out.json] [--md out.md] [--allow-synthetic]
 *
 * Reads bench records exported from a device, validates them strictly and
 * prints a Markdown report (or writes it with --md). Exit code 2 on invalid input.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { analyze, toMarkdown } from './analyze.ts';
import { ValidationError, parseJsonl } from './validate.ts';
import type { BenchRecord } from './schema.ts';

function main(argv: string[]): number {
  const files: string[] = [];
  let jsonOut: string | undefined;
  let mdOut: string | undefined;
  let allowSynthetic = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') jsonOut = argv[++i];
    else if (a === '--md') mdOut = argv[++i];
    else if (a === '--allow-synthetic') allowSynthetic = true;
    else if (a.startsWith('--')) {
      console.error(`unknown option ${a}`);
      return 64;
    } else files.push(a);
  }
  if (files.length === 0) {
    console.error('usage: analyze <file.jsonl> [...] [--json out.json] [--md out.md] [--allow-synthetic]');
    return 64;
  }
  const records: BenchRecord[] = [];
  try {
    for (const f of files) {
      try {
        records.push(...parseJsonl(readFileSync(f, 'utf8')));
      } catch (e) {
        if (e instanceof ValidationError) throw new ValidationError(`${f}: ${e.message}`);
        throw e;
      }
    }
    const report = analyze(records, { allowSynthetic });
    const md = toMarkdown(report);
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n');
    if (mdOut) writeFileSync(mdOut, md + '\n');
    if (!mdOut) console.log(md);
    return 0;
  } catch (e) {
    if (e instanceof ValidationError) {
      console.error(`invalid bench data: ${e.message}`);
      return 2;
    }
    throw e;
  }
}

process.exitCode = main(process.argv.slice(2));
