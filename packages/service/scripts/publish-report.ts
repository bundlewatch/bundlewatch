import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { type FileResult, type PullRequestReport, validatePrefix } from '@bundlewatch/core';

import { renderResultsArtifact } from '../src/pages/results-artifact.ts';
import { type ResultsFile, validateResultsPayload } from '../src/validators.ts';

// Only the fields used from the workflow_run event and GitHub REST responses.
type Repository = { full_name: string };
type RunAttempt = { id: number; run_attempt: number };
type WorkflowRun = RunAttempt & {
  workflow_id: number;
  event: string;
  path: string;
  conclusion: string;
  repository: Repository;
  head_repository: Repository | null;
  head_sha: string;
  head_branch: string;
  actor: { login: string };
  pull_requests: { number: number; base: { ref: string } }[];
};
type Artifact = {
  id: number;
  name: string;
  expired: boolean;
  size_in_bytes: number;
  digest: string | null;
  workflow_run: { id: number; head_sha: string } | null;
};
type PullRequest = {
  state: string;
  user: { login: string };
  head: { repo: Repository | null; sha: string; ref: string };
  base: { repo: Repository; sha: string; ref: string };
};

type PublishOptions = {
  repository: string;
  run: WorkflowRun;
  token: string;
  workflowFile: string;
  prefix?: string;
  request?: (url: string | URL, init: RequestInit) => Promise<Response>;
};

// Treat the file as untrusted even on same-repository PRs.
const MAX_BYTES = 512 * 1024;
const validSize = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

// Hosted results also accept legacy shapes. Require current CLI measurements.
function validFile(file: ResultsFile, compare: boolean): file is FileResult {
  if (file.error) {
    return (
      file.status === 'fail' &&
      file.size === undefined &&
      file.baseBranchSize === undefined &&
      file.maxSize === undefined
    );
  }
  if (!validSize(file.size) || !validSize(file.baseBranchSize)) return false;
  if (!compare && file.baseBranchSize !== 0) return false;
  if (file.status === 'removed') return compare && file.size === 0 && file.maxSize === 0;
  if (file.maxSize !== null && !validSize(file.maxSize)) return false;
  const over = file.maxSize !== null && file.size > file.maxSize;
  return file.status === (over ? 'fail' : 'pass');
}

async function readReport(response: Response, artifact: Artifact): Promise<PullRequestReport> {
  if (!response.ok || !response.body) throw new Error('Download failed');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('Report too large');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (artifact.digest !== `sha256:${digest}`) throw new Error('Report digest mismatch');
  const report: Record<keyof PullRequestReport, unknown> = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  );
  const { version, compare, headSha, baseSha, buildSha } = report;
  if (
    version !== 1 ||
    typeof compare !== 'boolean' ||
    typeof headSha !== 'string' ||
    typeof baseSha !== 'string' ||
    typeof buildSha !== 'string'
  ) {
    throw new Error('Invalid report metadata');
  }

  const { details, results } = validateResultsPayload(report.payload);
  const { fullResults, summary } = results;
  const status = fullResults.some((file) => file.status === 'fail') ? 'fail' : 'pass';
  if (
    !fullResults.length ||
    results.status !== status ||
    !fullResults.every((file) => validFile(file, compare))
  ) {
    throw new Error('Inconsistent file results');
  }
  return {
    version,
    headSha,
    baseSha,
    buildSha,
    compare,
    payload: { details, results: { status, summary, fullResults } },
  };
}

// Keep signed URLs, response bodies and validation errors out of Actions logs.
class GitHubError extends Error {}

export async function publishReport({
  repository,
  run,
  token,
  workflowFile,
  prefix,
  request = fetch,
}: PublishOptions): Promise<string> {
  const target = run.pull_requests?.[0];
  if (
    run.event !== 'pull_request' ||
    run.path !== `.github/workflows/${workflowFile}` ||
    !['success', 'failure'].includes(run.conclusion) ||
    run.repository.full_name !== repository ||
    run.head_repository?.full_name !== repository ||
    run.actor.login === 'dependabot[bot]' ||
    !target ||
    run.pull_requests.length !== 1
  )
    return 'Skipped ineligible CI run';

  const api = async (path: string, options: RequestInit = {}, expected = [200]) => {
    const response = await request(`https://api.github.com/repos/${repository}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2026-03-10',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      ...options,
    });
    if (!expected.includes(response.status)) {
      throw new GitHubError(`GitHub request failed (HTTP ${response.status})`);
    }
    return response;
  };
  const get = async <T>(path: string) => (await api(path)).json() as Promise<T>;

  // Only the trusted caller chooses the app. Bind its upload and PR artifact
  // to the same prefix, even if a PR changes its BundleWatch configuration.
  validatePrefix(prefix);
  const name = prefix
    ? `bundlewatch-${prefix}-${run.run_attempt}.json`
    : `bundlewatch-${run.run_attempt}.json`;
  const list = await get<{ total_count: number; artifacts: Artifact[] }>(
    `/actions/runs/${run.id}/artifacts?name=${name}`,
  );
  const [artifact] = list.artifacts;
  if (
    list.total_count !== 1 ||
    artifact?.name !== name ||
    artifact.expired ||
    artifact.workflow_run?.id !== run.id ||
    artifact.workflow_run.head_sha !== run.head_sha
  )
    return 'Skipped missing or ambiguous measurements';
  if (artifact.size_in_bytes > MAX_BYTES) throw new Error('Report too large');
  // archive:false uploads use the same download route but return raw bytes.
  const redirect = await api(`/actions/artifacts/${artifact.id}/zip`, {}, [302]);
  const location = redirect.headers.get('location');
  if (!location) throw new Error('Missing download URL');
  const url = new URL(location);
  if (url.protocol !== 'https:') throw new Error('Invalid download URL');
  // The signed storage URL must never receive the workflow token.
  const download = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  const report = await readReport(download, artifact);

  // The baseline label is display-only. Stacked PRs may compare with main
  // while targeting the previous branch. Verify the actual base separately.
  const { compare, buildSha, payload } = report;
  if (payload.details.prefix !== prefix) return 'Skipped mismatched application prefix';
  const { repoBranchBase } = payload.details;
  const details = { prefix, repoBranchBase, commitSha: run.head_sha };
  const body = renderResultsArtifact({ details, results: payload.results }, { compare, buildSha });
  if (Buffer.byteLength(body) > MAX_BYTES) throw new Error('Rendered report too large');

  // A delayed run can finish after a newer push, rerun, or base change.
  const branch = encodeURIComponent(run.head_branch);
  // The 2026 API omits merge_commit_sha on open PRs. The merge ref is
  // the commit checked out by the pull_request size job.
  const [pr, merge, latest] = await Promise.all([
    get<PullRequest>(`/pulls/${target.number}`),
    get<{ object: { sha: string } }>(`/git/ref/pull/${target.number}/merge`),
    get<{ workflow_runs: RunAttempt[] }>(
      `/actions/workflows/${run.workflow_id}/runs?event=pull_request&branch=${branch}&per_page=1`,
    ),
  ]);
  const [current] = latest.workflow_runs;
  if (
    current?.id !== run.id ||
    current.run_attempt !== run.run_attempt ||
    pr.state !== 'open' ||
    pr.user.login === 'dependabot[bot]' ||
    pr.head.repo?.full_name !== repository ||
    pr.base.repo.full_name !== repository ||
    pr.head.ref !== run.head_branch ||
    pr.head.sha !== run.head_sha ||
    pr.base.ref !== target.base.ref ||
    pr.base.sha !== report.baseSha ||
    report.headSha !== run.head_sha ||
    !buildSha ||
    buildSha !== merge.object.sha
  )
    return 'Skipped stale or mismatched measurements';

  // GitHub requires a letter or digit at the end. A prefix can end in '-' or '_'.
  const identifier = prefix ? `${prefix}-bundlewatch` : 'bundlewatch';
  await api(
    `/pulls/${target.number}/artifacts/${identifier}`,
    {
      method: 'PUT',
      body: JSON.stringify({ type: 'embedded_html', commit_oid: run.head_sha, body }),
    },
    [200, 201],
  );
  return `Published ${identifier} on PR #${target.number}`;
}

if (import.meta.main) {
  try {
    const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GH_TOKEN, BUNDLEWATCH_WORKFLOW_FILE } =
      process.env;
    if (!GITHUB_EVENT_PATH || !GITHUB_REPOSITORY || !GH_TOKEN || !BUNDLEWATCH_WORKFLOW_FILE)
      throw new Error('Missing workflow inputs');
    const { workflow_run: run }: { workflow_run: WorkflowRun } = JSON.parse(
      readFileSync(GITHUB_EVENT_PATH, 'utf8'),
    );
    console.log(
      await publishReport({
        repository: GITHUB_REPOSITORY,
        run,
        token: GH_TOKEN,
        workflowFile: BUNDLEWATCH_WORKFLOW_FILE,
        prefix: process.env.BUNDLEWATCH_REPORT_PREFIX || undefined,
      }),
    );
  } catch (error) {
    const reason = error instanceof GitHubError ? ` ${error.message}.` : '';
    console.warn(
      `::warning::Could not publish the BundleWatch report.${reason} The CI size verdict still applies.`,
    );
  }
}
