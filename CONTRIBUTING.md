# Contributing to Forge

Fork the repo and follow the [development guide](contributing/DEVELOPMENT.md) to build the CLI.
For a first contribution, look for a [good first issue](https://github.com/ryuudotgg/forge/issues?q=is:open+is:issue+label:%22good+first+issue%22) without a linked pull request.

## Pull requests

1. Create a branch from `main`. Use a name like `fix/worker-env` or `feat/oauth-provider`.
2. Add a test for the behavior you changed. For a bug, check that the test fails before the fix.
3. Update the [README](README.md) for changes to commands, flags, config keys or supported features. The test suite checks those lists against the CLI.
4. Run `pnpm check`, `pnpm typecheck` and `pnpm test`.
5. Link the issue with `Fixes #123`, describe what changed and say how you tested it. Open a draft if you want feedback before the change is ready.

Use a [Conventional Commits](https://www.conventionalcommits.org) title such as
`fix(auth): preserve custom sign-in routes`. Mark breaking changes with `!` before
the colon. A maintainer reviews the PR and squash merges it after CI passes.
The title becomes the commit message.

Please follow the [code of conduct](CODE_OF_CONDUCT.md). Contributions use the
[MIT license](LICENSE.md).
