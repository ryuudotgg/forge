# Development Guide

## Project Overview

Ryuu's Forge is a pnpm and Turborepo monorepo. The CLI scaffolds new monorepos
from composable addon definitions.

- `packages/cli` holds the CLI entry, its prompts and the lifecycle commands.
- `packages/core` holds the planning and apply engine.
- `packages/generators` holds the addon definitions and the templates they write.
- `tests/scenarios` holds the end to end scenarios, which run the built CLI.
- `tooling/*` holds the shared TypeScript config, the GitHub setup action and the Temper Report.

## Prerequisites

Ensure you have the following installed:

- Git
- [Node](https://nodejs.org)
  - Version: [.nvmrc](../.nvmrc)
- [PNPM](https://pnpm.io)
  - Version: [package.json#packageManager](../package.json)
- [Bun](https://bun.sh)
- [Yarn](https://yarnpkg.com)
  - Version: 4 or later, managed through `corepack`

The full `pnpm test` command runs scenarios with real Bun, npm, and Yarn package managers, so they must be available locally.

After installing dependencies, run `pnpm --dir apps/docs exec playwright-core install --only-shell chromium` once for the documentation tests and release builds. Repeat this step when Playwright changes its Chromium version.

## Documentation

Run `pnpm --dir apps/docs preview` to preview the Fumadocs site while editing.
Write guides in `apps/docs/content/docs` and add each page to the sidebar in `apps/docs/content/docs/meta.json`.
The build generates the command tables, configuration keys and catalog from Forge. In code blocks, write `@ryuugg/forge@VERSION` to use the CLI version being documented.

`pnpm --dir apps/docs build` creates the `dist` directory inside `apps/docs` for the workspace preview.
`pnpm --dir apps/docs test` rebuilds it, checks the pages in Chromium and runs the examples against a local registry.

For a release build, pass the absolute path to the published Forge tarball and its npm `dist.integrity` value.
Run `pnpm --dir apps/docs build --release /path/to/forge.tgz --integrity "$INTEGRITY"`.
The build checks the SHA-512 digest, generates the reference from that package and runs the examples against a local registry. It also checks the builder in Chromium and compares projects created from its two exports before replacing the site.

### Publish the latest docs

The Publish workflow verifies the public npm tarball, builds the docs from the matching Git tag, and checks the static files in Chromium.
Only the Promote Release Docs job receives Vercel credentials. It checks the file digest and npm `latest` before it promotes the staged deployment.
Check Public Docs then tests the routes anonymously and compares the two projects generated from the Studio recipe and builder export.

1. Use a dedicated Vercel project named `forge-docs`. Disconnect Git, disable previews, and protect every domain except custom domains with Vercel Authentication.
2. Add `forge.ryuu.gg` as the only custom domain. Point its DNS record at the CNAME that Vercel recommends.
3. Restrict the GitHub `docs` environment to the `main` branch. Set the `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` environment variables. Store a token scoped to that project in the `VERCEL_TOKEN` environment secret.
4. For the first deployment or a retry without npm writes, run **Publish** on `main` with `docs_only` selected. Later releases run automatically.

If an upload fails, the previous site stays live. Rerun failed jobs on the original run to reuse its verified artifact.
If only Check Public Docs fails, check the DNS record and deployment protection before rerunning that job.

## Getting Started

1. Clone the repository:

```bash
git clone git@github.com:<YOUR_USERNAME>/forge.git
cd forge
```

2. Install dependencies:

```bash
pnpm install
```

3. Build the CLI and run it:

```bash
pnpm build --filter=@ryuugg/forge
node packages/cli/dist/index.mjs --help
```

## Available Commands

| Command                                                    | What it does                                                                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm build`                                               | Builds every package.                                                                                                                             |
| `pnpm check`                                               | Runs Biome's formatter and linter.                                                                                                                |
| `pnpm check:fix`                                           | Fixes what Biome can fix.                                                                                                                         |
| `pnpm check:ws`                                            | Checks the workspace with Sherif.                                                                                                                 |
| `pnpm clean`                                               | Removes the root dependencies and build artifacts.                                                                                                |
| `pnpm clean:workspaces`                                    | Removes the dependencies and build artifacts of every package.                                                                                    |
| `pnpm dev`                                                 | Rebuilds the packages on save and reruns the CLI.                                                                                                 |
| `pnpm start`                                               | Runs the built CLI.                                                                                                                               |
| `pnpm tegami note`                                         | Writes a change file.                                                                                                                             |
| `pnpm tegami version --dry-run`                            | Previews the next release.                                                                                                                        |
| `pnpm test`                                                | Runs the package tests and the scenarios. Install smoke and the root script tests run in CI.                                                      |
| `pnpm test:focus packages/core/tests/sort-imports.test.ts` | Runs exact files under `packages/core/tests`, `packages/cli/tests`, or `packages/generators/tests`. Exits nonzero for missing or unmatched paths. |
| `pnpm test:unit`                                           | Runs the package tests only.                                                                                                                      |
| `pnpm test:coverage`                                       | Runs the package tests with a coverage report.                                                                                                    |
| `pnpm typecheck`                                           | Runs the type checks.                                                                                                                             |

When bumping Node, append the official multi-platform digest for the new Node bookworm-slim image to `nodeBookwormSlimDigests` in `packages/generators/src/versions.ts` and update the README. Keep earlier pins for projects that still use them. The Docker API scenarios use the repository's Node version to catch missing pins.

To test the generated Hono images, start Docker and run `pnpm --filter @ryuugg/scenarios test:docker`. The tests build both API variants, inspect each image layer and run the containers on temporary networks. The auth case also starts PostgreSQL. The Redis scenario starts a disposable Redis container, exercises the generated cache helper and stops Redis to test fallback. The default test suite skips the Docker scenarios.

## Code Style

We use [Biome](https://biomejs.dev) for code formatting and linting, alongside strict TypeScript configurations.

### TypeScript

- Enable strict mode for all TypeScript code
- Proper type definitions for all variables, parameters, and return types
- No `any` types and no `as` casts
- Use TypeScript's utility types when appropriate

### Effect

Services (`Context.Service`), typed errors (`Schema.TaggedError`), schema
validation, and IO (`FileSystem`) use the `effect` library. Do not introduce
`any` or `as` casts; prove types through Effect's type machinery instead.
User-facing CLI messages are natural sentences (lists via `Intl.ListFormat`).
Tooling and infra errors throw a Title Case prefix plus detail, e.g.
`Addon Not Found: ${id}`.

## Testing

We use [Vitest](https://vitest.dev) for testing. To run tests:

```bash
pnpm test           # Run Tests
pnpm test:coverage  # Run Tests With a Coverage Report
```

To run several files, pass their paths from the repository root. The focused
command reads core and generators from source, so it picks up changes without a build.

```bash
pnpm test:focus packages/cli/tests/config-input.test.ts packages/generators/tests/config.test.ts
```

When writing tests:

- Place test files in a directory outside `src`
- Use descriptive test names that explain the expected behavior
- Write both unit and integration tests where appropriate

### Byte identity gate

Record the scenario configs without running install smoke tests:

```bash
FORGE_RECORD_CONFIGS=/tmp/forge-configs pnpm test --filter=@ryuugg/scenarios --env-mode=loose --force
```

Only successful creations are recorded, not intentionally rejected configs.
Use an empty recording directory for each run. The extra flags pass it
through Turbo and rerun cached tests. Build the base CLI from the commit your
branch started from, in a separate checkout, with
`pnpm build --filter=@ryuugg/forge`. Build the current CLI with the same command.
Then compare projects generated by both CLIs:

```bash
node tests/scenarios/src/byte-identity.ts --configs /tmp/forge-configs --base-cli /path/to/base/packages/cli/dist/index.mjs --head-cli packages/cli/dist/index.mjs --scratch /tmp/forge-byte-identity
```

The script checks configs with no secondary web apps. If the base CLI's
`info workos --json` reports WorkOS as unavailable, the head CLI must still
generate each WorkOS project. The script counts those comparisons as skipped.
When both CLIs support WorkOS, it compares their output as usual.
For configs with optional addons, the script checks the base CLI's addon
catalog after generating the head project. It skips the comparison if the
base lacks a selected addon. A failed catalog query counts as a failure.

The script skips `.env`,
replaces module ids with their roots where the manifest, the lock and each
module's `forge.json` record them as ids, and sorts lockfile artifacts by
their normalized keys. It normalizes content hashes and base file names.
It prints each differing file and exits nonzero on differences
or CLI failures. Comparing zero configs also fails the gate. Generated
projects remain in the scratch directory.

### Wrangler updates

When bumping Wrangler in `packages/generators/src/versions.ts`, install the
generated Cloudflare API project with pnpm. Copy `config-schema.json` from
the server's installed Wrangler package into `tests/scenarios/src/fixtures`.
Replace the old fixture with `wrangler-<version>.json.fixture` using the new
version. Run `shasum -a 256` on the fixture and update
`wranglerSchemaDigest` in `tests/scenarios/src/smoke-configs.ts`. Check
`engines.node` in Wrangler's package manifest against `wranglerMinimumNode`
and the README. Install smoke verifies the digest and Node requirement.

### Deployment CLI updates

Update Fly and Railway manually. Renovate skips the release archives in
`deploymentBinaries` in `packages/generators/src/versions.ts`. For each new
Linux x86_64 release, check the archive against the publisher's SHA-256
digest with `shasum -a 256`. Use `tar -tzf` to confirm the archive still
contains `flyctl` or `railway` at its root. Update the URL and digest
together. The deployment scenarios stub downloads and checksum checks.

### Install smoke snapshots

The install smoke in `.depot/workflows/smoke.yml` scaffolds real projects and
installs them. On pull requests and `main` every install is pinned: it runs
the package manager's frozen lockfile install against a lockfile committed
under `tests/scenarios/snapshots`, one file per case and install. Rerunning an
unchanged commit installs the same tree, so the gate fails only for what the
commit changed. The timing report lists each case's lockfile hash.

When a change moves what a case installs (a bump in
`packages/generators/src/versions.ts`, a new template dependency), the frozen
install fails and the run resolves that case again from its old lockfile, so
only the changed packages move. The case carries on against the moved
lockfile, and the Install Snapshot job commits every moved file to the pull
request's branch. That run's gate fails on purpose, and the run on the new
commit gates. Pull requests from forks cannot be pushed to: the job summary
lists the moved files, and the `install-smoke-pinned-*` artifacts hold them.

To take newer transitive versions for a case, delete every one of its files
under `tests/scenarios/snapshots` in your pull request: a later install
reuses the lockfile an earlier one left in place. Its run resolves it fresh
from the registry and commits the result.

The Smoke Drift workflow runs the same cases nightly against the live
registry. It never gates. A case that fails there but passes on the snapshot
opens or updates the `Install smoke drift` issue, naming the packages whose
versions moved, and the first fully green night closes it. The Tarball smoke
step installs a freshly packed CLI, so it always resolves live.

### Coverage & the Temper Report

`pnpm test:coverage` runs the package tests and prints per-package coverage
(vitest's v8 provider). It is a report only. There are no thresholds, and no
coverage number fails the run. Scenario tests are e2e (they exercise the
built CLI in child processes), so they are intentionally not measured.

On pull requests, CI posts a single **⚒️ Temper Report** comment with each
package's temper and the _fresh steel_ number: how much of the PR's changed
lines are covered. The comment updates in place on new pushes. It is
narration, and no check reads it.

The comment ends with the _proof load_: the test cases and test lines the PR
adds and removes, against the source lines it adds and removes. Only code
files count (`.ts`, `.tsx`, `.js`, `.jsx` and their module variants), and every
changed line in one counts, blank lines and comments included. A code file
under a `tests/` or `fixtures/` folder, or named `*.test.*`, is test, so the
scenario utilities and the smoke scripts are test. Every other code file is
source, including the templates under `packages/generators/templates` and the
test files they scaffold. Lockfile snapshots, docs and workflows are not code,
so they count as neither. A test case is a changed line that opens an `it` or
`test` call, which makes the case count an estimate: an `it.each` table counts
once, and an edit to the line that opens a case counts as one added and one
removed.

To reproduce locally, run `pnpm test:coverage` and then
`node tooling/temper/src/report.ts`; it prints the same report to stdout,
including uncommitted changes (diffed against the merge base with
`origin/main`). Stage a new file first, because the diff leaves untracked
files out.

## Change files

If your pull request changes what Forge users see or can do, add one change
file under `.tegami/`. Skip it for changes limited to tests, internal
refactors or CI.

Use `pnpm tegami note` to write the file. The draft from `pnpm tegami` alone
does not follow the required format. In a terminal, `pnpm tegami note` asks
for the category, title, bump and body. Without a terminal, pass all four
as flags.

```bash
pnpm tegami note --category new --title "Yarn linker choice" --bump minor \
  --body "\`forge create\` asks which Yarn linker to use and writes it to \`.yarnrc.yml\`."
```

The category is `heads-up`, `new`, `improved` or `fixed`. The command names
the file after the UTC day and the title, the topic in lowercase words joined
by hyphens, such as `2026-10-03-yarn-linker-choice.md` under `.tegami`, and refuses
anything the version run would refuse before writing it. The file it writes
looks like this:

```markdown
---
packages:
  "@ryuugg/forge": minor
---

### ✨ Yarn linker choice

`forge create` asks which Yarn linker to use and writes it to `.yarnrc.yml`.
```

The file holds one `###` heading, its category's emoji, a space and a short
title with no asterisk, then one paragraph of plain text: no list, table,
code block, quote, HTML, rule, second heading or second paragraph, and no
line ending in a backslash. The categories, in changelog order:

| emoji | category | for                                                     |
| ----- | -------- | ------------------------------------------------------- |
| 🚨    | Heads up | a change users must act on, such as a removed flag      |
| ✨    | New      | a new capability, such as a framework, addon or command |
| 🎨    | Improved | existing behaviour that works better or faster          |
| 🐛    | Fixed    | a bug fix                                               |

The changelog groups each release by category under its version and the UTC
date of the version run, and links each entry to the pull request whose
commit added its change file, or to that commit when its title names no
pull request. `pnpm tegami version` and `pnpm tegami version --dry-run` refuse a
change file outside this format and name it.

`@ryuugg/forge` is the only published package. It bundles `@ryuugg/core`
and `@ryuugg/generators`, which stay private, so a change to either is
released by naming `@ryuugg/forge`. Each release gets one `v` tag.

Before 1.0, choose the bump based on the effect on users. The commit type
does not determine the bump.

- Use `minor` for a new capability or a breaking change.
- Use `patch` for a backward-compatible fix or improvement.
- Reserve `major` for a deliberate move to 1.0.

`pnpm tegami version --dry-run` previews the bump without writing anything.

### Cutting a release

1. On each push to `main`, the Release workflow checks for pending change
   files. If it finds any, it opens or updates the `chore: release x.y.z`
   pull request from `tegami/version-packages` and requests the maintainer's
   review.
2. The maintainer reviews the version changes, changelogs and publish lock
   before merging the pull request into `main`.
3. The Publish workflow verifies that the merge set the publish lock,
   tests the tarball and publishes to npm. Merging the version pull request
   approves publication.
4. **Verify Release** downloads that version from public npm without
   credentials. It checks the SHA-512 digest, package identity, CLI version
   and help output. It waits up to ten minutes for npm to serve the release
   and for `latest` to reach that version or a newer stable version.

If change files land during publication, the first push to `main` after the
GitHub release picks them up. You can also run Release manually on `main`
after publication. If Publish fails, rerun the failed jobs on the original
merge commit.

If only **Verify Release** fails, check the public package on npm. Run
`node scripts/verify-release.mts <version>` with the version from the merge
commit. Rerun only **Verify Release** on that commit once the check passes.

Never edit a `CHANGELOG.md`, the publish lock or a package version by hand.
Tegami writes all three.

## Debugging

Forge is a terminal CLI. `pnpm dev` runs `tsdown --watch`, which rebuilds on
save and re-runs the CLI after each successful build (via the `onSuccess`
hook in `packages/cli/tsdown.config.ts`), so a single `pnpm dev` gives you a
build-and-run loop for iterating on the prompt flow.

That auto-run executes in `packages/cli`, so to exercise a clean scaffold
into a fresh target, invoke the built CLI from a scratch directory instead:

```bash
cd /tmp/forge-scratch
node /path/to/forge/packages/cli/dist/index.mjs
```

To rerun a single test file, use [`pnpm test:focus`](#testing) from the repository root.

## Pull Requests

Before submitting a PR, please read our [Pull Request Guidelines](./PULL_REQUESTS.md) for detailed information about our PR process, including conventional commit formats and the review process.

## Need Help?

- Ask for help on [GitHub Discussions](https://github.com/ryuudotgg/forge/discussions)
- Check existing issues on [GitHub Issues](https://github.com/ryuudotgg/forge/issues)
- Review the [README](../README.md)
