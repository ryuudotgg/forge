# Rebuild the CI Fixture

From this directory, use an empty working directory for the scaffold.
The published 0.1.1 CLI predates the conditional test step in GitHub CI.

```sh
output="$PWD/studio-0.1.1.tar.gz"
cd "$(mktemp -d)"
cat >forge.json <<'JSON'
{"name":"studio","packageManager":"pnpm","web":"nextjs","backend":"self","database":"none","authentication":"none","emailProvider":"none","addons":["github-ci","vitest"]}
JSON
pnpm dlx @ryuugg/forge@0.1.1 create --config forge.json --no-install --no-git
COPYFILE_DISABLE=1 tar -czf "$output" studio
```

Keep the generated module IDs and their matching Forge records together.
The verifier edits a temporary copy before it runs the upgrade.

## Rebuild the Vite Practice Project

Use the same CLI to create the TanStack recipe. Simulate an older generated Vite version in both the catalog and its saved base. The reader makes the conflicting edit after download.

```sh
output="$PWD/portal-vite.tar.gz"
cd "$(mktemp -d)"
cat >forge.json <<'JSON'
{"name":"portal","web":"tanstack-router","webApps":[{"name":"admin","framework":"nextjs","client":true}],"backend":"hono","packageManager":"pnpm","database":"none","authentication":"none","emailProvider":"none","addons":[]}
JSON
pnpm dlx @ryuugg/forge@0.1.1 create --config forge.json --no-install --no-git
cd portal
node <<'JS'
const fs = require("node:fs")
const { createHash } = require("node:crypto")
const path = "pnpm-workspace.yaml"
const lock = require("./.forge/lock.json")
const entry = lock.artifacts["project:file:" + path]
const base = fs.readFileSync(path, "utf8").replace("vite: 8.4.2", "vite: 7.1.0")

fs.unlinkSync(".forge/bases/" + entry.hash)
entry.hash = createHash("sha256").update(base).digest("hex")
fs.writeFileSync(".forge/bases/" + entry.hash, base)
fs.writeFileSync(".forge/lock.json", JSON.stringify(lock, null, 2) + "\n")
fs.writeFileSync(path, base)
JS
cd ..
COPYFILE_DISABLE=1 tar --exclude='.env' -czf "$output" portal
```
