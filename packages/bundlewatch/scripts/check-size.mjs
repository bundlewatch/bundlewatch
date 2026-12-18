// Own-repository PR builds only. Measure the published entry points once and
// keep the CLI's logs, statuses and exit code, even if report export fails.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

import { createResultsPayload } from '@bundlewatch/core';

import bundlewatch from '../dist/index.js';
import { resolveConfig } from '../src/config.ts';
import { loadConfig } from '../src/load-config.ts';
import { printReport } from '../src/print-report.ts';

const config = await loadConfig({ globs: [] });
if (!config.files?.length) throw new Error('Missing bundle size budgets');

const result = await bundlewatch(config);
process.exitCode = printReport(result);

let operation = 'read the PR event from GITHUB_EVENT_PATH';
try {
  const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const headSha = pr.head.sha;
  const baseSha = pr.base.sha;

  operation = 'build the results payload';
  // Allowlist result fields. The Node API also returns a hosted results URL.
  const { status, summary, fullResults } = result;
  // On stacked PRs the comparison branch can differ from the PR's base ref.
  const { ci, prefix, compare } = resolveConfig(config, { ciWarnings: false });
  const report = {
    version: 1,
    headSha,
    baseSha,
    buildSha: process.env.GITHUB_SHA,
    compare,
    payload: createResultsPayload(
      { status, summary, fullResults },
      { prefix, repoBranchBase: ci.repoBranchBase },
    ),
  };
  const json = JSON.stringify(report);
  operation = 'write the report file';
  writeFileSync(process.argv[2], json, { flag: 'wx' });
  operation = 'set the upload flag in GITHUB_OUTPUT';
  appendFileSync(process.env.GITHUB_OUTPUT, 'report=true\n');
} catch (error) {
  // Raw messages can include fragments of the PR event or local file paths.
  const reason = error?.code ?? error?.name ?? 'unknown error';
  console.warn(
    `::warning::Could not export the BundleWatch report. Failed to ${operation} (${reason}).`,
  );
}
