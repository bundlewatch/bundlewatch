// Own-repository PR builds only. Measure the published entry points once and
// keep the CLI's logs, statuses and exit code, even if report export fails.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

import { createResultsPayload } from '@bundlewatch/core';

import bundlewatch from '../dist/index.js';
import { loadConfig } from '../src/load-config.ts';
import { printReport } from '../src/print-report.ts';

const config = await loadConfig({ globs: [] });
if (!config.files?.length) throw new Error('Missing bundle size budgets');

const result = await bundlewatch(config);
process.exitCode = printReport(result);

try {
  const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  // Allowlist result fields. The Node API also returns a hosted results URL.
  const { status, summary, fullResults } = result;
  const report = {
    version: 1,
    headSha: pr.head.sha,
    baseSha: pr.base.sha,
    buildSha: process.env.GITHUB_SHA,
    compare: config.compare !== false,
    payload: createResultsPayload({ status, summary, fullResults }, { prefix: config.prefix }),
  };
  writeFileSync(process.argv[2], JSON.stringify(report), { flag: 'wx' });
  appendFileSync(process.env.GITHUB_OUTPUT, 'report=true\n');
} catch {
  console.warn('::warning::Could not export the BundleWatch report.');
}
