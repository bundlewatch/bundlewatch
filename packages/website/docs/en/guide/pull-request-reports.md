---
title: Pull request reports
description: Publish a BundleWatch size report in GitHub's Artifacts tab using the built-in Actions token.
---

# Pull request reports

Review file sizes, changes and remaining budgets in the **Artifacts** tab on GitHub.com. Each push updates the same report. The [commit status and Details link](./using-bundlewatch.md#github-statuses) still work if publication fails.

- Enable [Pull Request Artifacts](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts) in your GitHub account's **Feature preview** settings.
- Use a BundleWatch release with [`--report-json`](../reference/cli.md#json-report) and the reusable workflow. Versions through 1.2.0 lack both. Check `npx bundlewatch --help` before adding these files.
- Use the built-in `GITHUB_TOKEN`. The token from BundleWatch's web setup has only `repo:status` and cannot publish a PR report.

## 1. Export measurements

If you already follow the [GitHub Actions guide](./using-bundlewatch.md#github-actions), replace the last step with the measurement and upload steps below. Otherwise save this as `.github/workflows/bundlewatch.yml`. Adapt the build and tracked branch to your project.

```yaml
name: bundlewatch

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read
  statuses: write

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
      - run: npm ci
      - run: npm run build
      - id: measure
        run: npx bundlewatch --report-json "$RUNNER_TEMP/bundlewatch-$GITHUB_RUN_ATTEMPT.json"
        env:
          BUNDLEWATCH_GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        if: >-
          !cancelled() && steps.measure.outputs.report == 'true' &&
          github.event_name == 'pull_request' &&
          github.event.pull_request.head.repo.full_name == github.repository &&
          github.event.pull_request.user.login != 'dependabot[bot]'
        continue-on-error: true
        with:
          path: ${{ runner.temp }}/bundlewatch-${{ github.run_attempt }}.json
          archive: false
          retention-days: 1
```

The temporary Actions artifact contains file paths, sizes and any measurement errors. A failed budget check still exports measurements and fails the job. The upload requires a successful export and uses the attempt number so a rerun cannot pick up an old file.

## 2. Publish after CI

Get the full commit SHA for your installed BundleWatch release with [GitHub CLI](https://cli.github.com/). Review [the publisher](https://github.com/bundlewatch/bundlewatch/blob/main/.github/workflows/publish-report.yml) at that revision before granting it write access.

```sh
version=$(node -p "require('bundlewatch/package.json').version")
gh api "repos/bundlewatch/bundlewatch/commits/v$version" --jq .sha
```

Replace `PUBLISHER_SHA` with that SHA in `.github/workflows/bundlewatch-report.yml`. Commit both files to your default branch. Only the publisher needs permission to write to pull requests. It runs the pinned BundleWatch code and validates the uploaded JSON without running code from the PR.

```yaml
name: BundleWatch report

on:
  workflow_run:
    workflows: [bundlewatch]
    types: [completed]

permissions: {}

jobs:
  publish:
    permissions:
      contents: read
      actions: read
      pull-requests: write
    uses: bundlewatch/bundlewatch/.github/workflows/publish-report.yml@PUBLISHER_SHA
```

`workflows` matches the **name** of the measuring workflow. If your workflow is named `CI` in `ci.yml`, use `workflows: [CI]` and add `with: { workflow-file: ci.yml }` alongside `uses`. The default filename is `bundlewatch.yml`.

## Multiple applications

For example, configure [prefixes](../reference/configuration.md#prefix) `shop` and `admin`. Run the check job once per app with each app's own configuration. Include the prefix in both the export path and the upload path, for example on the first attempt `bundlewatch-shop-1.json` and `bundlewatch-admin-1.json`.

Replace the publishing workflow's `jobs` section with the following, using the same SHA. A mismatched prefix skips publication. The two reports appear as `shop-bundlewatch` and `admin-bundlewatch`.

```yaml
jobs:
  publish:
    strategy:
      matrix:
        app: [shop, admin]
    permissions:
      contents: read
      actions: read
      pull-requests: write
    uses: bundlewatch/bundlewatch/.github/workflows/publish-report.yml@PUBLISHER_SHA
    with:
      prefix: ${{ matrix.app }}
```

## Verify or disable reports

Open a same-repository PR and wait for both workflows to finish. Check that the report shows the latest PR head. Push again to verify the update. If you see no report, check the publisher log.

- Forks, Dependabot PRs, cancelled builds and stale revisions are skipped. If the base changed, update the PR and run the check again.
- For a missing upload, check the workflow filename, prefix and attempt number. Rerun all jobs if the upload expired.
- For a 403, check the publishing job's permissions and your organization's Actions policy. Keep PR write access out of the build job.
- The publisher limits input and rendered HTML to 512 KiB each. Reports show up to 200 files, prioritizing failures. Totals include every file.

To stop publication, disable the second workflow. To remove the export as well, delete the upload step and revert the measurement command to `npx bundlewatch`.
