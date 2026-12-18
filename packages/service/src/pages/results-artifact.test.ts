import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ResultsData, ResultsFile } from '../validators.ts';
import { renderResultsArtifact } from './results-artifact.ts';
import { renderResultsPage } from './results-page.ts';

const payload = (fullResults: ResultsFile[]): ResultsData => ({
  details: { prefix: 'store', repoBranchBase: 'main', commitSha: 'abc1234abcd' },
  results: {
    status: fullResults.some((file) => file.status === 'fail') ? 'fail' : 'pass',
    summary: 'summary',
    fullResults,
  },
});

const measured = (filePath: string, size: number, baseBranchSize = 0): ResultsFile => ({
  filePath,
  size,
  baseBranchSize,
  maxSize: 100,
  status: size > 100 ? 'fail' : 'pass',
});

test('standalone report shares the verdict and changes with the hosted report', () => {
  const data = payload([
    measured('near.js', 90, 90),
    measured('over.js', 104, 104),
    { ...measured('added.js', 40), maxSize: null },
    { filePath: 'gone.js', size: 0, status: 'removed', baseBranchSize: 10 },
    { filePath: '*.css', error: 'missing', status: 'fail' },
  ]);
  const page = renderResultsArtifact(data, { buildSha: 'def5678abcd' });
  for (const output of [page, renderResultsPage({ payload: data })]) {
    for (const part of [
      'over.js is 4B over',
      'adds <b>40B',
      'removes <b>10B',
      '14.7% larger',
      'new file',
      'removed',
      'No limit',
      '2 files didn’t change',
      'All 5 files',
    ]) {
      assert.ok(output.includes(part), part);
    }
  }
  assert.match(page, /store.*PR head.*abc1234.*Built.*def5678/s);
  assert.match(page, /missing.*over\.js.*near\.js.*Changes from main/s);
  assert.match(page, /<style>.*<details>/s);
  assert.doesNotMatch(page, /<script|<link|href=|src=|url\(|@font-face/i);
});

test('missing and disabled comparisons show limits without claiming additions', () => {
  const data = payload([measured('fresh.js', 30)]);
  for (const compare of [true, false]) {
    const page = renderResultsArtifact(data, { compare });
    assert.match(page, compare ? /No baseline available/ : /Comparison disabled/);
    assert.match(page, /Size against limit.*70B under/s);
    assert.doesNotMatch(page, /new file|Changes from|This commit adds|Built/);
  }
});

test('escapes text from the build including paths, errors and branch names', () => {
  const attack = '</style><script>alert(1)</script>';
  const data = payload([
    measured(attack, 95, 40),
    { filePath: 'oops', status: 'fail', error: attack },
  ]);
  data.details.repoBranchBase = attack;
  const page = renderResultsArtifact(data);
  assert.ok(page.includes('&lt;script&gt;'));
  assert.ok(!page.includes('<script>'));
});

test('limits long lists, keeping failures, near limits and whole-report totals', () => {
  const data = payload([
    ...Array.from({ length: 300 }, (_, i) => measured(`${i}.js`, 2, 1)),
    measured('at-limit.js', 100, 100),
    measured('failed.js', 102, 101),
  ]);
  const page = renderResultsArtifact(data);
  assert.match(page, /all 302 files. 102 omitted/);
  assert.match(page, /adds <b>301B/);
  assert.match(page, /failed\.js.*at-limit\.js.*Showing 200 files/s);
  assert.match(renderResultsPage({ payload: data }), /All 302 files/);
});

test('counts all unchanged files and says how many fit in the report', () => {
  const data = payload(
    Array.from({ length: 500 }, (_, i) => measured(`${i}.js`, i < 10 ? 2 : 1, 1)),
  );
  const artifact = renderResultsArtifact(data);
  assert.ok(artifact.includes('<summary>490 files didn’t change (190 shown)</summary>'));
  assert.ok(!artifact.includes('200.js'));
  assert.ok(
    renderResultsPage({ payload: data }).includes('<summary>490 files didn’t change</summary>'),
  );
});

test('reports unchanged files even when only changed rows fit', () => {
  const data = payload([
    ...Array.from({ length: 200 }, (_, i) => measured(`${i}.js`, 2, 1)),
    measured('unchanged.js', 1, 1),
  ]);
  const page = renderResultsArtifact(data);
  assert.ok(page.includes('1 file didn’t change (0 shown)'));
  assert.ok(!page.includes('<summary>1 file didn’t change'));
});
