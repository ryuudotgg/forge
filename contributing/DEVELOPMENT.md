# Developing Forge

Use the Node.js version in [.nvmrc](../.nvmrc) and the pnpm version in
[package.json](../package.json). The full test suite also runs Git, npm, Bun
and Yarn 4 or newer.

```bash
git clone git@github.com:YOUR_USERNAME/forge.git
cd forge
pnpm install
pnpm build --filter=@ryuugg/forge
node packages/cli/dist/index.mjs --help
```

`pnpm dev` rebuilds the CLI on save and runs it in `packages/cli`. To try
creating a project, run `node /path/to/forge/packages/cli/dist/index.mjs`
from an empty directory.

## Where to work

| Directory | Contents |
| --- | --- |
| `packages/cli` | Commands, flags and prompts |
| `packages/core` | Project state, planning, file merges and writes |
| `packages/generators` | Frameworks, addons, templates and dependency versions |
| `tests/scenarios` | Tests that run the built CLI |
| `tooling` | Shared TypeScript config, CI setup and coverage reports |

Use strict TypeScript without `any` or `as` casts. Use Effect for services
(`Context.Service`), errors (`Schema.TaggedError`), validation and file access
(`FileSystem`). Write CLI messages as sentences and format lists with
`Intl.ListFormat`.

## Checks

| Command | What it checks |
| --- | --- |
| `pnpm check` | Biome lint and formatting. Run `pnpm check:fix` to apply fixes. |
| `pnpm check:ws` | Workspace dependencies and package metadata |
| `pnpm typecheck` | TypeScript in each package |
| `pnpm test:unit` | Package tests |
| `pnpm test` | Package tests and CLI scenarios |
| `pnpm test:coverage` | Package coverage for the Temper Report |

Put tests in each package's `tests/` directory. Use Vitest for pure functions
and `it.effect` for Effect programs. For tests that share services or temporary
directories, see the layer helpers in `packages/core/tests/layers.ts`.

To run just the CLI help tests, use `pnpm --filter @ryuugg/forge exec vitest run help.test.ts`.
Run `node --test scripts/tegami.test.mts` from the root for release script changes.

CI posts coverage on pull requests. The report includes coverage of changed
lines and counts of changed tests and source lines. Coverage has no pass
threshold. To preview the report, run `pnpm test:coverage` and then
`node tooling/temper/src/report.ts`. Stage new files so the diff includes them.

### Comparing generated projects

For a refactor that should leave generated files unchanged, build the CLI
on both your branch and its base in separate checkouts. Record successful
scenario configs in an empty directory, then compare both builds.

```bash
FORGE_RECORD_CONFIGS=/tmp/forge-configs pnpm test --filter=@ryuugg/scenarios --env-mode=loose --force
node tests/scenarios/src/byte-identity.ts --configs /tmp/forge-configs --base-cli /path/to/base/packages/cli/dist/index.mjs --head-cli packages/cli/dist/index.mjs --scratch /tmp/forge-byte-identity
```

The comparison skips secondary web apps and `.env`, normalizes generated IDs
and hashes, and leaves both projects in the scratch directory. It fails on
differences, CLI errors or zero comparable configs.

### Install smoke snapshots

Install smoke runs only in CI. Check both **Install Smoke** jobs in
[Smoke](../.depot/workflows/smoke.yml). The gate also passes when both jobs
skip a change that doesn't affect generated projects.

Each install uses a frozen lockfile from `tests/scenarios/snapshots`. If a
template or dependency change makes the lockfile stale, CI resolves it again,
commits the updated snapshots to the PR branch and fails the original run.
Check the run on the new commit. For forks, download the updated files from
the `install-smoke-pinned-*` artifacts and commit them yourself.

To refresh a case's transitive dependencies, delete all its snapshots in
your PR. Later installs in the same case reuse earlier lockfiles.

The nightly Smoke Drift workflow checks the live registry. It opens or
updates the `Install smoke drift` issue for failures that pass with pinned
dependencies. The tarball test always installs from the live registry.

## Change files

Releases are on hold. Leave `.tegami/` untouched until the maintainer starts
the first release.

After that, run `pnpm tegami note` for changes users will notice. The bare
`pnpm tegami` command drafts a file that fails Forge's format checks.
The note covers `@ryuugg/forge`, which bundles core and generators. Before 1.0,
use a minor bump for features or breaking changes and a patch for fixes or
improvements.

```bash
pnpm tegami note --category new --title "Preview updates" --bump minor \
  --body 'Run `forge update --dry-run` to see which files would change.'
```

Use `heads-up`, `new`, `improved` or `fixed` and a single paragraph.
Preview the release with `pnpm tegami version --dry-run`. CI writes package
versions, changelogs and the publish lock.
