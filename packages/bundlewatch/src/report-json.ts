import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

import {
  type AnalyzeResult,
  type BundlewatchReport,
  createResultsPayload,
} from '@bundlewatch/core';

import type { ResolvedConfig } from './config.ts';

type PullRequestEvent = {
  pull_request?: { head?: { sha?: unknown }; base?: { sha?: unknown } };
};

// The PR target can differ from the baseline branch, especially on stacked PRs.
const revisions = () => {
  const { GITHUB_ACTIONS, GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_SHA } = process.env;
  if (!GITHUB_ACTIONS || GITHUB_EVENT_NAME !== 'pull_request') return {};
  if (!GITHUB_EVENT_PATH || !GITHUB_SHA) throw new Error('Missing GitHub event inputs');
  const { pull_request: pr }: PullRequestEvent = JSON.parse(
    readFileSync(GITHUB_EVENT_PATH, 'utf8'),
  );
  const headSha = pr?.head?.sha;
  const baseSha = pr?.base?.sha;
  if (typeof headSha !== 'string' || !headSha || typeof baseSha !== 'string' || !baseSha) {
    throw new Error('Missing PR revisions');
  }
  return { headSha, baseSha, buildSha: GITHUB_SHA };
};

/** Export is optional. Never change a completed size check's verdict. */
export const writeReport = (
  path: string,
  { status, summary, fullResults }: AnalyzeResult,
  { ci, prefix, compare }: ResolvedConfig,
): void => {
  let operation = 'read the PR revisions from GITHUB_EVENT_PATH and GITHUB_SHA';
  try {
    const commits = revisions();
    operation = 'build the results payload';
    // Only pass measured results. The Node API also returns a hosted URL.
    const report: BundlewatchReport = {
      version: 1,
      ...commits,
      compare,
      payload: createResultsPayload(
        { status, summary, fullResults },
        { prefix, repoBranchBase: ci.repoBranchBase },
      ),
    };
    const json = JSON.stringify(report);
    operation = 'write the report file';
    writeFileSync(path, json, { flag: 'wx' });
    if (process.env.GITHUB_ACTIONS && process.env.GITHUB_OUTPUT) {
      operation = 'set the upload flag in GITHUB_OUTPUT';
      appendFileSync(process.env.GITHUB_OUTPUT, 'report=true\n');
    }
  } catch (error) {
    // Raw messages can include fragments of the PR event or local file paths.
    const failure: NodeJS.ErrnoException | undefined = error instanceof Error ? error : undefined;
    const reason = failure?.code ?? failure?.name ?? 'unknown error';
    const label = process.env.GITHUB_ACTIONS ? '::warning::' : '[WARNING] ';
    console.warn(
      `${label}Could not export the BundleWatch report. Failed to ${operation} (${reason}).`,
    );
  }
};
