---
packages:
  "@ryuugg/forge": minor
---

### ✨ Updates for selected addons

Use `forge update --only vscode` to update VS Code files and leave other addons pending. Repeat `--only` to update more addons together.

Forge now records which addons own shared package keys in lock format 6. Older CLIs cannot read that format. If Forge cannot verify ownership in an older project, run a full `forge update` before selecting addons.

Forge saves declined changes as one patch per file. When you update only some keys in a shared package manifest, an older patch can still include changes you accepted.
