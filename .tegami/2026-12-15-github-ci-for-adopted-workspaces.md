---
packages:
  "@ryuugg/forge": minor
---

### ✨ GitHub CI for adopted workspaces

Run `forge add github-ci` in an adopted pnpm workspace to run your existing root scripts in GitHub Actions. The workflow uses your pnpm pin, `.nvmrc`, and committed lockfile. It runs whichever of `check`, `check:ws`, `typecheck`, and `test` you define.
