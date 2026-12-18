import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { renderResultsArtifact } from '../src/pages/results-artifact.ts';
import { validateResultsPayload } from '../src/validators.ts';

// Local limits for the pilot. Treat the file as untrusted even on our own PRs.
const MAX_BYTES = 512 * 1024;
const validSize = (n) => Number.isSafeInteger(n) && n >= 0;

// Hosted results also accept legacy shapes. The pilot only accepts the
// measurements and verdicts produced by this repository's current CLI.
function validFile(file, compare) {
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

async function readReport(response, artifact) {
  if (!response.ok || !response.body) throw new Error('Download failed');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('Report too large');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (artifact.digest !== `sha256:${digest}`) throw new Error('Report digest mismatch');
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (report.version !== 1 || typeof report.compare !== 'boolean') {
    throw new Error('Invalid report version or comparison mode');
  }

  const { details, results } = validateResultsPayload(report.payload);
  const { fullResults } = results;
  const failed = fullResults.some((file) => file.status === 'fail');
  if (
    !fullResults.length ||
    results.status !== (failed ? 'fail' : 'pass') ||
    !fullResults.every((file) => validFile(file, report.compare))
  ) {
    throw new Error('Inconsistent file results');
  }
  return { ...report, prefix: details.prefix, repoBranchBase: details.repoBranchBase, results };
}

// Keep signed URLs, response bodies and validation errors out of Actions logs.
class GitHubError extends Error {}

export async function publishReport({ repository, run, token, request = fetch }) {
  if (
    run.event !== 'pull_request' ||
    run.path !== '.github/workflows/ci.yml' ||
    !['success', 'failure'].includes(run.conclusion) ||
    run.repository.full_name !== repository ||
    run.head_repository?.full_name !== repository ||
    run.actor.login === 'dependabot[bot]' ||
    run.pull_requests.length !== 1
  )
    return 'Skipped ineligible CI run';

  const [target] = run.pull_requests;
  const api = async (path, options = {}, expected = [200]) => {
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
  const get = async (path) => (await api(path)).json();

  // archive:false uploads use the same download route but return raw bytes.
  const name = `bundlewatch-${run.run_attempt}.json`;
  const list = await get(`/actions/runs/${run.id}/artifacts?name=${name}`);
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
  const redirect = await api(`/actions/artifacts/${artifact.id}/zip`, {}, [302]);
  const url = new URL(redirect.headers.get('location'));
  if (url.protocol !== 'https:') throw new Error('Invalid download URL');
  // The signed storage URL must never receive the workflow token.
  const download = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  const report = await readReport(download, artifact);

  // The baseline label is display-only. Stacked PRs may compare with main
  // while targeting the previous branch. Verify the actual base separately.
  const { prefix, repoBranchBase, results, compare, buildSha } = report;
  const details = { prefix, repoBranchBase, commitSha: run.head_sha };
  const body = renderResultsArtifact({ details, results }, { compare, buildSha });
  if (Buffer.byteLength(body) > MAX_BYTES) throw new Error('Rendered report too large');

  // A delayed run can finish after a newer push, rerun, or base change.
  const branch = encodeURIComponent(run.head_branch);
  // The 2026 API omits merge_commit_sha on open PRs. The merge ref is
  // the commit checked out by the pull_request size job.
  const [pr, merge, latest] = await Promise.all([
    get(`/pulls/${target.number}`),
    get(`/git/ref/pull/${target.number}/merge`),
    get(`/actions/workflows/ci.yml/runs?event=pull_request&branch=${branch}&per_page=1`),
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

  const identifier = prefix ? `bundlewatch-${prefix}` : 'bundlewatch';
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
    const { workflow_run: run } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    console.log(
      await publishReport({
        repository: process.env.GITHUB_REPOSITORY,
        run,
        token: process.env.GH_TOKEN,
      }),
    );
  } catch (error) {
    const reason = error instanceof GitHubError ? ` ${error.message}.` : '';
    console.warn(
      `::warning::Could not publish the BundleWatch report.${reason} The CI size verdict still applies.`,
    );
  }
}
