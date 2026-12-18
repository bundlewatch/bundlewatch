import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { createProject, runCli, startWorld, type World } from './harness.ts';

let world: World;
before(async () => {
  world = await startWorld();
});
after(() => world.close());

const fixture = (maxSize: string) => {
  const cwd = createProject({
    'package.json': JSON.stringify({
      bundlewatch: {
        bundlewatchServiceHost: world.url,
        files: [{ path: './file.js', maxSize, compression: 'none' }],
      },
    }),
    'file.js': '12345',
    'event.json': JSON.stringify({
      pull_request: { base: { sha: 'base', ref: 'stack-parent' }, head: { sha: 'head' } },
    }),
  });
  const report = path.join(cwd, 'report.json');
  const env = {
    CI: 'true',
    GITHUB_ACTIONS: 'true',
    GITHUB_ACTION: 'measure',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_REPOSITORY: 'owner/repo',
    GITHUB_REF: 'refs/pull/1/merge',
    GITHUB_BASE_REF: 'main',
    GITHUB_HEAD_REF: 'feature',
    GITHUB_SHA: 'merge',
    GITHUB_EVENT_PATH: path.join(cwd, 'event.json'),
    GITHUB_OUTPUT: path.join(cwd, 'outputs'),
    BUNDLEWATCH_GITHUB_TOKEN: 'private-token',
  };
  return {
    cwd,
    env,
    report,
    collect: () => runCli('new', world, cwd, ['--report-json', report], env),
  };
};

for (const maxSize of ['10B', '1B']) {
  test(`PR measurement matches the built CLI at ${maxSize} and exports only report data`, async () => {
    const { cwd, env, report, collect } = fixture(maxSize);
    world.baseline = { './file.js': { size: 4, maxSize: 10, compression: 'none' } };
    const cli = await runCli('new', world, cwd, [], env);
    const outcome = await collect();
    assert.deepEqual(outcome, cli);
    assert.equal(outcome.status, maxSize === '1B' ? 1 : 0);
    assert.equal(outcome.requests.filter((r) => r.path === '/store/lookup').length, 1);
    assert.ok(!outcome.requests.some((r) => r.path === '/store'));
    assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'report=true\n');
    const json = readFileSync(report, 'utf8');
    assert.doesNotMatch(json, /private-token|http:|githubAccessToken|message/);
    const data = JSON.parse(json);
    assert.deepEqual(data, {
      version: 1,
      headSha: 'head',
      baseSha: 'base',
      buildSha: 'merge',
      compare: true,
      payload: {
        details: { repoBranchBase: 'main' },
        results: {
          status: outcome.status ? 'fail' : 'pass',
          summary: data.payload.results.summary,
          fullResults: [
            {
              filePath: './file.js',
              status: outcome.status ? 'fail' : 'pass',
              size: 5,
              baseBranchSize: 4,
              maxSize: maxSize === '1B' ? 1 : 10,
            },
          ],
        },
      },
    });
    assert.ok(outcome.stdout.includes(data.payload.results.summary));
  });
}

test('an existing report cannot be uploaded on export failure or mask the verdict', async () => {
  const { env, report, collect } = fixture('10B');
  writeFileSync(report, 'old');
  const outcome = await collect();
  assert.equal(outcome.status, 0);
  assert.equal(readFileSync(report, 'utf8'), 'old');
  assert.equal(existsSync(env.GITHUB_OUTPUT), false);
  assert.match(
    outcome.stderr.join(' '),
    /::warning::Could not export.*write the report file.*EEXIST/,
  );
});

test('an unreadable event identifies the input and preserves a failing size check', async () => {
  const { env, report, collect } = fixture('1B');
  env.GITHUB_EVENT_PATH += '.missing';
  const outcome = await collect();
  assert.equal(outcome.status, 1);
  assert.equal(existsSync(report), false);
  assert.equal(existsSync(env.GITHUB_OUTPUT), false);
  assert.match(outcome.stderr.join(' '), /::warning::Could not export.*GITHUB_EVENT_PATH.*ENOENT/);
});

test('invalid event JSON warns without printing its contents', async () => {
  const { env, collect } = fixture('10B');
  writeFileSync(env.GITHUB_EVENT_PATH, 'private-event-data');
  const outcome = await collect();
  assert.equal(outcome.status, 0);
  assert.equal(existsSync(env.GITHUB_OUTPUT), false);
  assert.match(outcome.stderr.join(' '), /GITHUB_EVENT_PATH.*SyntaxError/);
  assert.doesNotMatch(outcome.stderr.join(' '), /private-event-data/);
});

test('a partial PR event cannot produce a report with missing revisions', async () => {
  const { env, report, collect } = fixture('10B');
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { head: { sha: 'head' } } }));
  assert.equal((await collect()).status, 0);
  assert.equal(existsSync(report), false);
  assert.equal(existsSync(env.GITHUB_OUTPUT), false);
});

test('an invalid configuration fails without an upload', async () => {
  const { cwd, env, report, collect } = fixture('10B');
  writeFileSync(path.join(cwd, 'package.json'), '{}');
  assert.equal((await collect()).status, 1);
  assert.equal(existsSync(report), false);
  assert.equal(existsSync(env.GITHUB_OUTPUT), false);
});
