---
packages:
  "@ryuugg/forge": patch
---

### 🐛 Update checks on fresh checkouts

When only the root `.env` file is missing, `forge update --check` now reports that the project is up to date. Run `forge update` to create the file locally.
