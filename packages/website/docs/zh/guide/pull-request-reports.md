---
title: Pull Request 报告
description: 使用 GitHub Actions 内置的 token，在 GitHub 的 Artifacts 标签页发布 BundleWatch 体积报告。
---

# Pull Request 报告

在 GitHub.com 的 **Artifacts** 标签页查看文件体积、变化和剩余预算。每次推送都会更新同一份报告。发布失败时，[提交状态和 Details 链接](./using-bundlewatch.md#github-statuses)仍然可用。

- 在 GitHub 账户的 **Feature preview** 设置中启用 [Pull Request Artifacts](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts)。
- 请使用提供 [`--report-json`](../reference/cli.md#json-report) 和可复用工作流的 BundleWatch 版本。1.2.0 及更早版本均不支持。添加文件前请运行 `npx bundlewatch --help` 确认。
- 使用内置的 `GITHUB_TOKEN`。BundleWatch 网页生成的 token 只有 `repo:status` 权限，无法发布 PR 报告。

## 1. 导出测量结果 {#export-measurements}

如果已按 [GitHub Actions 指南](./using-bundlewatch.md#github-actions)配置工作流，请将最后一步替换为下面的测量和上传步骤。否则，请将以下内容保存为 `.github/workflows/bundlewatch.yml`，按项目需要调整构建命令和跟踪分支。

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

临时 Actions 产物包含文件路径、体积和测量错误。超出限制时仍会导出测量结果，检查任务仍然失败。只有导出成功才会上传。文件名中的运行次数可防止重新运行时使用旧文件。

## 2. CI 完成后发布 {#publish-after-ci}

使用 [GitHub CLI](https://cli.github.com/) 获取已安装的 BundleWatch 版本对应的完整提交 SHA。授予写入权限前，请检查该版本的[发布工作流](https://github.com/bundlewatch/bundlewatch/blob/main/.github/workflows/publish-report.yml)。

```sh
version=$(node -p "require('bundlewatch/package.json').version")
gh api "repos/bundlewatch/bundlewatch/commits/v$version" --jq .sha
```

在 `.github/workflows/bundlewatch-report.yml` 中将 `PUBLISHER_SHA` 替换为该 SHA。把两个文件提交到默认分支。只有发布任务需要 PR 写入权限。它运行固定版本的 BundleWatch 代码，验证上传的 JSON，且不执行 PR 中的代码。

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

`workflows` 匹配测量工作流的**名称**。如果工作流名为 `CI`，文件名为 `ci.yml`，请使用 `workflows: [CI]`，并在与 `uses` 同级的位置添加 `with: { workflow-file: ci.yml }`。默认文件名为 `bundlewatch.yml`。

## 多个应用 {#multiple-applications}

例如，为两个应用配置`prefix` `shop` 和 `admin`。使用各自的配置分别运行检查任务。导出和上传路径都要包含前缀，例如首次运行时为 `bundlewatch-shop-1.json` 和 `bundlewatch-admin-1.json`。

使用相同的 SHA，将发布工作流的 `jobs` 替换为以下内容。前缀不匹配时会跳过发布。两份报告的名称分别为 `shop-bundlewatch` 和 `admin-bundlewatch`。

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

## 验证或停用报告 {#verify-or-disable-reports}

在同一仓库内创建 PR，等待两个工作流完成。确认报告中显示最新的 PR 源分支提交。再次推送，验证报告是否更新。如果看不到报告，请查看发布日志。

- 来自 fork 或 Dependabot 的 PR、已取消的构建和过期的提交会跳过发布。如果目标分支已更改，请更新 PR 并重新运行检查。
- 如果找不到上传的文件，请检查工作流文件名、前缀和运行次数。上传的文件过期后，请重新运行所有任务。
- 如果收到 403，请检查发布任务的权限和组织的 Actions 策略。不要给构建任务授予 PR 写入权限。
- 输入文件和渲染后的 HTML 各自的上限为 512 KiB。报告最多显示 200 个文件，优先显示失败的文件。汇总包含所有文件。

要停止发布，请停用第二个工作流。如需停止导出，请删除上传步骤并将测量命令改回 `npx bundlewatch`。
