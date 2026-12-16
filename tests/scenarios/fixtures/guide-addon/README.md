# Test a Forge addon locally

From a fresh Forge checkout, run these commands at the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @ryuugg/scenarios exec vitest run src/scenarios/addon-distribution.test.ts
```

The test packs this private example and serves it from a local HTTP registry.
It uses no registry credentials and never publishes the package. The postinstall script
would write a sentinel file if it ran. The test checks that the file never appears.

Keep the scoped name and exact version in `package.json` and `forge-addon.json`
identical. Put the descriptor at the package root. Its `files` map supplies the
text for each output under `tooling/addons/acme/guide/`. Forge ignores package
entry points. Change the descriptor and bump both versions together for a new release.
