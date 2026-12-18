import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import type { PullRequestReport } from '@bundlewatch/core';

import { publishReport } from './publish-report.ts';

const repository = 'owner/repo';
const repo = { full_name: repository };
const token = 'secret-token';

function fixture(workflowFile = 'ci.yml', prefix?: string) {
  const run = {
    id: 123,
    workflow_id: 42,
    path: `.github/workflows/${workflowFile}`,
    event: 'pull_request',
    conclusion: 'success',
    repository: repo,
    head_repository: repo,
    head_sha: 'head',
    head_branch: 'feature/a',
    run_attempt: 2,
    actor: { login: 'author' },
    pull_requests: [{ number: 17, base: { ref: 'stack-parent' } }],
  };
  const pr = {
    state: 'open',
    user: { login: 'author' },
    head: { repo, sha: 'head', ref: run.head_branch },
    base: { repo, sha: 'base', ref: 'stack-parent' },
  };
  const report: PullRequestReport = {
    version: 1,
    compare: true,
    headSha: 'head',
    baseSha: 'base',
    buildSha: 'merge',
    payload: {
      details: { prefix },
      results: {
        status: 'pass',
        summary: 'Passed',
        fullResults: [
          {
            filePath: '<script>bad()</script>',
            size: 12,
            maxSize: 15,
            baseBranchSize: 10,
            status: 'pass',
          },
        ],
      },
    },
  };
  const [file] = report.payload.results.fullResults;
  assert.ok(file);
  const artifact = {
    id: 29,
    name: prefix ? `bundlewatch-${prefix}-2.json` : 'bundlewatch-2.json',
    expired: false,
    size_in_bytes: 420,
    workflow_run: { id: 123, head_sha: 'head' },
  };
  const latest = { id: 123, run_attempt: 2 };
  const writes: { path: string; type: string; commit_oid: string; body: string }[] = [];
  const options: { status: number; bytes?: string; missing?: boolean; digest?: string } = {
    status: 201,
  };
  const storage = 'https://storage.example/measurements';
  const requests: (string | URL)[] = [];
  async function request(url: string | URL, init: RequestInit) {
    requests.push(url);
    const bytes = options.bytes ?? JSON.stringify(report);
    if (url instanceof URL) {
      assert.equal(url.href, storage);
      assert.equal(init.headers, undefined);
      assert.equal(init.redirect, 'error');
      return new Response(bytes);
    }
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${token}`);
    assert.equal(init.redirect, 'manual');
    const root = `https://api.github.com/repos/${repository}`;
    assert.ok(url.startsWith(root));
    const path = url.slice(root.length);
    if (init.method === 'PUT') {
      assert.ok(typeof init.body === 'string');
      writes.push({ path, ...JSON.parse(init.body) });
      return new Response('{}', { status: options.status });
    }
    switch (path) {
      case `/actions/runs/123/artifacts?name=${artifact.name}`: {
        const digest =
          options.digest ?? 'sha256:' + createHash('sha256').update(bytes).digest('hex');
        const artifacts = options.missing ? [] : [{ digest, ...artifact }];
        return Response.json({ total_count: artifacts.length, artifacts });
      }
      case '/actions/artifacts/29/zip':
        return new Response(null, { status: 302, headers: { location: storage } });
      case '/pulls/17':
        return Response.json(pr);
      case '/git/ref/pull/17/merge':
        return Response.json({ object: { sha: 'merge' } });
      case '/actions/workflows/42/runs?event=pull_request&branch=feature%2Fa&per_page=1':
        return Response.json({ workflow_runs: [latest] });
      default:
        assert.fail(`Unexpected request ${path}`);
    }
  }
  const publish = () => publishReport({ repository, run, token, request, workflowFile, prefix });
  return { run, pr, latest, artifact, report, file, options, requests, writes, publish };
}

type Changes = Record<string, (context: ReturnType<typeof fixture>) => void>;

test('creates and updates the same HTML artifact, using GitHub for identity', async () => {
  const { report, publish, writes, options } = fixture();
  report.payload.details = { repoOwner: 'evil', repoBranchBase: 'main', commitSha: 'wrong' };
  await publish();
  options.status = 200;
  await publish();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], writes[1]);
  assert.ok(writes[0]);
  const { path, type, commit_oid, body } = writes[0];
  assert.equal(path, '/pulls/17/artifacts/bundlewatch');
  assert.equal(type, 'embedded_html');
  assert.equal(commit_oid, 'head');
  assert.match(body, /PR head.*head.*Built.*merge.*Changes from main/s);
  assert.match(body, /&lt;script&gt;/);
  assert.doesNotMatch(body, /evil|wrong|stack-parent|<script>|secret-token/);
});

test('a failed size check still publishes every failure under its prefix', async () => {
  const { run, report, publish, writes } = fixture('bundlewatch.yml', 'store');
  run.conclusion = 'failure';
  report.payload.results = {
    status: 'fail',
    summary: 'failed',
    fullResults: Array.from({ length: 6 }, (_, i) => ({
      status: 'fail',
      filePath: `file-${i}.js`,
      size: 22,
      maxSize: 15,
      baseBranchSize: 0,
    })),
  };
  await publish();
  assert.ok(writes[0]);
  assert.equal(writes[0].path, '/pulls/17/artifacts/store-bundlewatch');
  assert.match(writes[0].body, /6 files are over their limits.*file-5.js/s);
});

test('two apps in one workflow publish separate reports even with a trailing underscore', async () => {
  const shop = fixture('Frontend checks.yaml', 'shop');
  const admin = fixture('Frontend checks.yaml', 'admin_');
  await Promise.all([shop.publish(), admin.publish()]);
  assert.equal(shop.writes[0]?.path, '/pulls/17/artifacts/shop-bundlewatch');
  assert.equal(admin.writes[0]?.path, '/pulls/17/artifacts/admin_-bundlewatch');
});

for (const prefix of ['admin', undefined]) {
  test(`a PR cannot redirect the ${prefix ?? 'default'} publisher to another app`, async () => {
    const { report, publish, writes } = fixture('ci.yml', prefix);
    report.payload.details.prefix = 'shop';
    assert.match(await publish(), /mismatched application prefix/);
    assert.deepEqual(writes, []);
  });
}

test('rejects an invalid caller prefix before looking up the upload', async () => {
  const { publish, requests } = fixture('ci.yml', 'app&name=other');
  await assert.rejects(publish(), /prefix/);
  assert.deepEqual(requests, []);
});

test('publishes limits without a baseline', async () => {
  const { file, publish, writes } = fixture('bundlewatch.yml');
  file.baseBranchSize = 0;
  await publish();
  assert.match(writes[0]?.body ?? '', /No baseline available/);
});

for (const [reason, change] of Object.entries({
  push: ({ run }) => (run.event = 'push'),
  'other workflow': ({ run }) => (run.path = '.github/workflows/other.yml'),
  cancelled: ({ run }) => (run.conclusion = 'cancelled'),
  fork: ({ run }) => (run.head_repository = { full_name: 'fork/repo' }),
  Dependabot: ({ pr }) => (pr.user.login = 'dependabot[bot]'),
  'no associated PR': ({ run }) => (run.pull_requests = []),
  'ambiguous PR': ({ run }) => run.pull_requests.push({ number: 18, base: { ref: 'main' } }),
  'missing result': ({ options }) => (options.missing = true),
  'other run': ({ artifact }) => (artifact.workflow_run.id = 234),
  expired: ({ artifact }) => (artifact.expired = true),
  'old attempt': ({ latest }) => latest.run_attempt++,
  'newer run': ({ latest }) => latest.id++,
  'closed PR': ({ pr }) => (pr.state = 'closed'),
  'new head': ({ pr }) => (pr.head.sha = 'next'),
  'new base': ({ pr }) => (pr.base.sha = 'next'),
  'wrong head': ({ report }) => (report.headSha = 'other'),
  'wrong build': ({ report }) => (report.buildSha = 'other'),
} satisfies Changes)) {
  test(`skips ${reason}`, async () => {
    const context = fixture();
    change(context);
    assert.match(await context.publish(), /^Skipped/);
    assert.deepEqual(context.writes, []);
  });
}

for (const [reason, change] of Object.entries({
  'wrong digest': ({ options }) => (options.digest = 'wrong'),
  'large input': ({ options }) => (options.bytes = 'x'.repeat(512 * 1024 + 1)),
  'invalid JSON': ({ options }) => (options.bytes = 'not json'),
  'unsupported schema': ({ report, options }) =>
    (options.bytes = JSON.stringify({ ...report, version: 2 })),
  'non-string build SHA': ({ report, options }) =>
    (options.bytes = JSON.stringify({ ...report, buildSha: 123 })),
  'invalid prefix': ({ report }) => (report.payload.details.prefix = '../store'),
  'missing path': ({ file }) => Reflect.deleteProperty(file, 'filePath'),
  'invalid size': ({ file }) => (file.size = -1),
  'inconsistent verdict': ({ report }) => (report.payload.results.status = 'fail'),
} satisfies Changes)) {
  test(`rejects ${reason} without writing`, async () => {
    const context = fixture();
    change(context);
    await assert.rejects(context.publish());
    assert.deepEqual(context.writes, []);
  });
}

test('publication errors reach the workflow warning handler', async () => {
  const { options, publish } = fixture();
  options.status = 403;
  await assert.rejects(publish(), /GitHub request failed/);
});
