---
packages:
  "@ryuugg/forge": minor
---

### ✨ Updates for selected addons

Use `forge update --only vscode` to update VS Code files and leave other addons pending. Repeat `--only` to select more addons. Forge records shared package keys in lock format 6, which older CLIs cannot read. If Forge cannot verify ownership, run a full `forge update` first. Forge saves one patch per file, so an older patch for a shared manifest may still include changes you accepted.
