// Own-repository PR builds only. Measure the published entry points once and
// keep the CLI's logs, statuses and exit code, even if report export fails.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

import { createResultsPayload, type PullRequestReport } from '@bundlewatch/core';
import bundlewatch from 'bundlewatch';

import { resolveConfig } from '../src/config.ts';
import { loadConfig } from '../src/load-config.ts';
import { printReport } from '../src/print-report.ts';

type PullRequestEvent = {
  pull_request: { head: { sha: string }; base: { sha: string } };
};

const config = await loadConfig({ globs: [] });
if (!config.files?.length) throw new Error('Missing bundle size budgets');

const result = await bundlewatch(config);
process.exitCode = printReport(result);

let operation = 'read the PR event from GITHUB_EVENT_PATH';
try {
  const { GITHUB_EVENT_PATH, GITHUB_SHA, GITHUB_OUTPUT } = process.env;
  assert.ok(GITHUB_EVENT_PATH);
  const { pull_request: pr }: PullRequestEvent = JSON.parse(
    readFileSync(GITHUB_EVENT_PATH, 'utf8'),
  );
  const headSha = pr.head.sha;
  const baseSha = pr.base.sha;
  assert.ok(headSha && baseSha);

  operation = 'read the build commit from GITHUB_SHA';
  assert.ok(GITHUB_SHA);
  operation = 'build the results payload';
  // Allowlist result fields. The Node API also returns a hosted results URL.
  const { status, summary, fullResults } = result;
  // On stacked PRs the comparison branch can differ from the PR's base ref.
  const { ci, prefix, compare } = resolveConfig(config, { ciWarnings: false });
  const report: PullRequestReport = {
    version: 1,
    headSha,
    baseSha,
    buildSha: GITHUB_SHA,
    compare,
    payload: createResultsPayload(
      { status, summary, fullResults },
      { prefix, repoBranchBase: ci.repoBranchBase },
    ),
  };
  const json = JSON.stringify(report);
  operation = 'write the report file';
  const reportPath = process.argv[2];
  assert.ok(reportPath);
  writeFileSync(reportPath, json, { flag: 'wx' });
  operation = 'set the upload flag in GITHUB_OUTPUT';
  assert.ok(GITHUB_OUTPUT);
  appendFileSync(GITHUB_OUTPUT, 'report=true\n');
} catch (error) {
  // Raw messages can include fragments of the PR event or local file paths.
  const failure: NodeJS.ErrnoException | undefined = error instanceof Error ? error : undefined;
  const reason = failure?.code ?? failure?.name ?? 'unknown error';
  console.warn(
    `::warning::Could not export the BundleWatch report. Failed to ${operation} (${reason}).`,
  );
}
