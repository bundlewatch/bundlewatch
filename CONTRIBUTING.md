# Contributing

## Setup

You need Node.js 24 (see `.nvmrc`) and pnpm, which Corepack provides:

```sh
corepack enable
pnpm install
```

pnpm is configured to refuse dependency versions published less than a day ago, dependency install scripts nobody has reviewed, and versions whose publishing provenance is weaker than an earlier release's (see `pnpm-workspace.yaml`).

## Commands

| Command              | What it does                                                           |
| -------------------- | ---------------------------------------------------------------------- |
| `pnpm check`         | Formatting (Oxfmt) and lint (Oxlint) checks                            |
| `pnpm format`        | Formats everything                                                     |
| `pnpm typecheck`     | TypeScript in every package                                            |
| `pnpm build`         | Builds the CLI and the service bundle                                  |
| `pnpm test`          | Unit and integration tests                                             |
| `pnpm test:contract` | Compares the built CLI with bundlewatch 0.4.2 (run `pnpm build` first) |

Each package also has its own scripts, for example `pnpm --filter bundlewatch test` or `pnpm --filter @bundlewatch/service dev`.

Source files are TypeScript that Node.js runs directly, so tests need no build step. Relative imports use the `.ts` extension, and only type syntax that can be erased is allowed (no enums or namespaces).

## Compatibility

bundlewatch runs in many CI pipelines that pin old versions, and results links live on in GitHub statuses forever. Before changing behavior, read [CONTRACT.md](CONTRACT.md):

- Anything listed there must keep working for 0.x CLIs, 0.x self-hosted services, and existing links.
- If a change is intentional, add it to [MIGRATION.md](MIGRATION.md) and to the "documented differences" in `packages/contract-tests`.
- Ports of the libraries 0.x depended on (`bytes`, `ci-env`, `glob`, `gzip-size`, `brotli-size`, `jsonpack`) are tested against the original packages. Keep those tests passing.

## Pull request reports

On same-repository PRs, the [size job](.github/workflows/ci.yml) uploads measurements as a JSON file with one-day retention, even when a file exceeds its budget. The [default branch workflow](.github/workflows/publish-bundle-report.yml) calls the same [reusable publisher](.github/workflows/publish-report.yml) we document for [other repositories](packages/website/docs/en/guide/pull-request-reports.md). It verifies the run and the current PR revisions, then renders the report from the JSON. Only that job gets permission to write pull requests. Keep PR code and dependencies out of it.

The publisher must check out the repository and commit of the called workflow (`job.workflow_repository` and `job.workflow_sha`). The GitHub event and token belong to the caller. Test a release from a different repository using its full commit SHA, including an over-budget build and a second push to the same PR. The CLI and workflow use the same release tag.

To view the report, [enable Pull Request Artifacts](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts) and open the PR’s **Artifacts** tab. Forks and Dependabot PRs skip publication. A missing report does not change the size verdict. Check the **Publish bundle report** run for warnings or a stale revision. Maintainers can disable that workflow without changing CI, branch baselines or hosted results links.

## Releasing the CLI

Only `packages/bundlewatch` is published to npm. Every other package, including new ones, must have `"private": true` in its `package.json`. CI fails otherwise.

One-time setup, done by an npm owner of `bundlewatch`:

1. On npmjs.com, open the package settings and add a trusted publisher:
   - GitHub Actions
   - repository `bundlewatch/bundlewatch`
   - workflow `release.yml`
   - environment `npm-production`
2. Then disallow publishing with tokens.
3. Create the `npm-production` environment in the repository settings, restricted to tags matching `v*.*.*`, with a required reviewer. Do this before `release.yml` reaches `main`: GitHub creates an unprotected environment the first time a workflow names one.
4. Add a tag ruleset so only maintainers can create `v*` tags. Otherwise anyone with push access could publish.
5. Make the first release a prerelease, such as `1.0.0-rc.1`, to check the trusted publisher setup.

For each release:

1. Update `version` in `packages/bundlewatch/package.json` and merge the change.
2. Tag the commit with that version, for example `git tag v1.0.1 && git push origin v1.0.1`.

The [release workflow](.github/workflows/release.yml) runs every check, then publishes to npm with provenance through trusted publishing. Only its publish job can request the token for npm, and it runs no code from the repository or its dependencies: it checks the tarball that the pack job built, by digest and version, and publishes it. A version with a prerelease suffix, such as `1.1.0-rc.1`, is published under the `next` tag. After a successful release, the website redeploys and shows the new version in its nav; prereleases don't change it.

## Deploying

- **Service:** deploys on every change to `main` that touches it. Setup and runbook: [packages/service/README.md](packages/service/README.md).
- **Website:** GitHub Actions builds website-related changes and uploads the files to AWS Amplify, both on `main` and in pull-request previews. Releases also rebuild production. Setup and moving the bundlewatch.io domain: [packages/website/README.md](packages/website/README.md).
