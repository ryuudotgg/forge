# Contributing to Ryuu's Forge

Thanks for your interest in contributing to Ryuu's Forge! This document outlines the process and guidelines for contributing.

## Getting Started

### 1. Fork the Repository

Click the "Fork" button on GitHub to create your own copy of the repository.

### 2. Clone Your Fork

```bash
git clone git@github.com:YOUR_USERNAME/forge.git
cd forge
```

### 3. Install Dependencies

```bash
pnpm install
```

### 4. Create a Branch

Use a descriptive name following our branch naming convention:

```bash
git checkout -b feat/something-awesome
```

Branch prefixes:

- `feat/` for new features.
- `fix/` for bug fixes.
- `docs/` for documentation.
- `chore/` for maintenance.
- `refactor/` for refactoring.

## Development Workflow

We follow strict development guidelines to maintain code quality and consistency. Please read our [Development Guide](contributing/DEVELOPMENT.md) for detailed information about our coding standards, testing requirements, and development workflow.

## Pull Request Process

For detailed information about our contribution process, including PR guidelines, review process, and merge strategy, please refer to our [Pull Request Guide](contributing/PULL_REQUESTS.md).

## Tools

- TypeScript runs in strict mode, with Effect for services, errors and IO.
- pnpm manages the workspaces, and Turborepo runs the tasks.
- Biome formats and lints the code.
- Vitest runs the tests.
- Depot CI and GitHub Actions run the workflows.

## Code Style Principles

- Types are strict, with no `any` and no `as` casts.
- Plain, readable code wins over clever code.
- Names are descriptive rather than short.

## Test Placement and Harnesses

All package tests live in the package's `tests/` directory. Source directories do not contain test files.

Use `it.effect` when the behavior under test returns an Effect or needs an Effect test service. Use an `@effect/vitest` layer-scoped suite when multiple tests share a service layer or a scoped resource. Core service tests can use the `layerTest` factories in `packages/core/tests/layers.ts` for State, ConfigStore, Environment, and Subprocess. Those factories create temporary directories with `FileSystem.makeTempDirectoryScoped`, so the suite owns cleanup.

Use the classic Vitest harness for synchronous pure functions, table tests, and existing suites that gain no clearer setup from layers. Use the classic `withTempDir` helper when the test callback is Promise-based instead of Effect-based. Keep mock layers inline with the suite or test that owns them. Do not replace a stable classic suite unless the layer version reduces setup or makes resource ownership clearer.

## Documentation

For any new features or changes:

1. Update the README when you add or change a command, flag, config key or feature. Its tests compare the commands, flags, config keys and feature list with the CLI.
2. Update `contributing/DEVELOPMENT.md` when you change how the repository is built, tested or released.

## Need Help?

- **Questions**: [GitHub Discussions](https://github.com/ryuudotgg/forge/discussions)
- **Issues**: [GitHub Issues](https://github.com/ryuudotgg/forge/issues)
- **Documentation**: [README](README.md)
- **Community**: [Discord](https://discord.gg/YaarU42KxQ)

## Good First Issues

Looking for a place to start? Check our [good first issues](https://github.com/ryuudotgg/forge/issues?q=is:open+is:issue+label:%22good+first+issue%22) for bugs or features with a relatively limited scope.

## License

By contributing to Ryuu's Forge, you agree that your contributions will be licensed under its [MIT license](LICENSE.md).
