const { deepStrictEqual, ok } = require("node:assert/strict")
const { execFileSync, spawnSync } = require("node:child_process")
const { createHash } = require("node:crypto")
const { lstatSync, mkdtempSync, readFileSync, writeFileSync } = require("node:fs")
const { join } = require("node:path")
const { isDeepStrictEqual } = require("node:util")

const { FORGE_PREVIEW: output, GITHUB_SHA: baseSha, RUNNER_TEMP: temp } = process.env
const scratch = mkdtempSync(join(temp, "forge-tools-"))
const index = { ...process.env, GIT_INDEX_FILE: join(scratch, "index") }
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const digest = bytes => createHash("sha256").update(bytes).digest("hex")
const managers = {
  pnpm: {
    lock: "pnpm-lock.yaml",
    resolve: ["install", "--lockfile-only", "--no-frozen-lockfile", "--ignore-scripts"],
    frozen: ["install", "--frozen-lockfile", "--ignore-scripts"]
  },
  npm: {
    lock: "package-lock.json",
    resolve: ["install", "--package-lock-only", "--ignore-scripts"],
    frozen: ["ci", "--ignore-scripts"]
  },
  yarn: {
    lock: "yarn.lock", pkg: "@yarnpkg/cli-dist",
    resolve: ["install", "--mode=update-lockfile", "--no-immutable"],
    frozen: ["install", "--immutable", "--mode=skip-build"]
  },
  bun: {
    lock: "bun.lock", pkg: "@oven/bun-linux-x64", binary: "@oven/bun-linux-x64/bin/bun",
    resolve: ["install", "--lockfile-only", "--ignore-scripts"],
    frozen: ["install", "--frozen-lockfile", "--ignore-scripts"]
  }
}
const locks = [...Object.values(managers).map(manager => manager.lock), "bun.lockb", "npm-shrinkwrap.json"]

function git(...args) {
  return execFileSync("git", args, { env: index, maxBuffer: 16 * 1024 * 1024 })
}

function names(...args) {
  return new TextDecoder("utf-8", { fatal: true }).decode(git(...args, "-z")).split("\0").slice(0, -1)
}

function location(path) {
  ok(typeof path === "string" && !/[\\:\p{Cc}\p{Cf}]/u.test(path))
  for (const part of path.split("/")) {
    ok(!["", ".", "..", ".git"].includes(part.toLowerCase()))
  }
  return path
}

function pathOf(path) {
  for (const part of location(path).split("/")) {
    ok(!/^\.env(?:\.|$)/i.test(part) || part === ".env.example")
  }
  return path
}

function checkTree() {
  for (const entry of names("ls-files", "--stage")) {
    ok(/^100(644|755) /.test(entry))
  }
}

function install(directory, ...packages) {
  execFileSync("npm", ["install", "--prefix", directory, "--ignore-scripts", "--no-audit",
    "--no-fund", "--no-package-lock", ...packages], { cwd: scratch })

  return join(directory, "node_modules")
}

async function resolveForge() {
  const registry = process.env.npm_config_registry || "https://registry.npmjs.org/"
  const response = await fetch(new URL("@ryuugg%2fforge/latest", registry), { redirect: "error" })
  ok(response.ok)
  const { version } = await response.json()
  ok(typeof version === "string" && stable.test(version))

  const modules = install(scratch, "@ryuugg/forge@" + version)
  const pkg = join(modules, "@ryuugg/forge")
  deepStrictEqual(JSON.parse(readFileSync(join(pkg, "package.json"))).version, version)
  return join(modules, ".bin/forge")
}

function update(cli, flag) {
  const args = flag ? ["update", flag, "--json"] : ["update", "--json"]
  const run = spawnSync(cli, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
  ok(!run.error && !run.signal)
  const result = JSON.parse(run.stdout)
  const { forgeResultVersion, command, status, written, removed, moved, conflicts, refusals } = result
  ok(forgeResultVersion === 1 && command === "update")
  ok([written, removed, moved, conflicts, refusals].every(Array.isArray))

  if (flag) {
    git("diff", "--quiet")
    deepStrictEqual(names("ls-files", "--others"), [])
  }

  const check = flag === "--check"
  const pending = written.length + removed.length + moved.length
  if (check && status === "refused") {
    ok(run.status === 2 && !pending && conflicts.length + refusals.length > 0)
    const items = conflicts.map(({ path, key }) => {
      ok(typeof key === "string" && !/[\p{Cc}\p{Cf}]/u.test(key))
      return key ? { path: location(path), key } : { path: location(path) }
    })
    return { status, items: items.concat(refusals.map(({ path }) => ({ path: location(path) }))) }
  }

  ok(status === (flag ? "preview" : "done") && !conflicts.length && !refusals.length)
  ok(run.status === (check && pending ? 2 : 0))
  return {
    status,
    pending,
    changes: {
      written: written.filter(path => path !== ".env").map(pathOf).sort(),
      removed: removed.map(pathOf).sort(),
      moved: moved.map(({ from, to }) => ({ from: pathOf(from), to: pathOf(to) }))
    }
  }
}

function expectedPaths({ written, removed, moved }) {
  const paths = new Map()
  const tracked = new Set(names("ls-files"))
  for (const { from, to } of moved) {
    const files = [...tracked].filter(path => path === from || path.startsWith(from + "/"))
    ok(files.length)
    for (const file of files) {
      paths.set(file, false)
      paths.set(to + file.slice(from.length), true)
    }
  }

  for (const path of removed) {
    if (paths.get(path) && !tracked.has(path)) paths.delete(path)
    else paths.set(path, false)
  }
  for (const path of written) paths.set(path, true)
  for (const path of paths.keys()) {
    pathOf(path)
    ok(!locks.includes(path))
  }
  return paths
}

const diff = ["diff", "--cached", "--no-renames", "--no-ext-diff", "--no-textconv", baseSha]

function stageChanges(expected) {
  git("add", "-A", "--", ".")
  checkTree()
  const paths = names(...diff, "--name-only")
  const files = new Set(names("ls-files"))
  for (const path of names("ls-files", "--others")) ok(path === ".env")
  for (const path of paths) {
    pathOf(path)
    if (path.startsWith(".forge/")) {
      if (/^\.forge\/bases\/[a-f0-9]{64}$/.test(path)) {
        if (files.has(path)) ok(path === ".forge/bases/" + digest(readFileSync(path)))
      } else {
        ok(files.has(path) && [".forge/manifest.json", ".forge/lock.json"].includes(path))
      }
      if (!expected.has(path)) continue
    }

    deepStrictEqual(files.has(path), expected.get(path))
    expected.delete(path)
  }
  ok(!expected.size)
  return paths
}

function inputs(path, raw, yaml) {
  const data = path === "pnpm-workspace.yaml" ? yaml.parse(raw) : JSON.parse(raw)
  const fields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies",
    "peerDependenciesMeta", "dependenciesMeta", "bundleDependencies", "bundledDependencies",
    "trustedDependencies", "overrides", "resolutions", "catalog", "catalogs", "workspaces",
    "packageExtensions", "patchedDependencies", "ignoredOptionalDependencies"]
  if (path === "pnpm-workspace.yaml") fields.push("packages")
  else fields.push("name", "version", "packageManager")

  return [data.pnpm?.overrides, data.pnpm?.patchedDependencies, data.pnpm?.packageExtensions,
    data.pnpm?.ignoredOptionalDependencies, ...fields.map(key => data[key])]
}

function needsRefresh(paths) {
  const manifests = paths.filter(path => /(^|\/)package\.json$/.test(path) || path === "pnpm-workspace.yaml")
  if (!manifests.length) return false

  const yaml = manifests.includes("pnpm-workspace.yaml")
    ? require(join(install(join(scratch, "parser"), "yaml@__YAML_VERSION__"), "yaml")) : undefined
  const before = new Set(names("ls-tree", "-r", "--name-only", baseSha))
  return manifests.some(path => {
    if (!before.has(path) || !lstatSync(path, { throwIfNoEntry: false })) return true

    const previous = git("show", baseSha + ":" + path).toString()
    return !isDeepStrictEqual(inputs(path, previous, yaml), inputs(path, readFileSync(path, "utf8"), yaml))
  })
}

function verifyInstall(refresh, manager, version) {
  const { lock, pkg, binary, resolve, frozen } = managers[manager]
  const modules = install(join(scratch, "manager"), (pkg ?? manager) + "@" + version)
  const command = join(modules, binary ?? ".bin/" + manager)
  const env = { ...process.env, YARN_ENABLE_SCRIPTS: "false", YARN_IGNORE_PATH: "1" }
  deepStrictEqual(execFileSync(command, ["--version"], { env }).toString().trim(), version)

  if (refresh) {
    execFileSync(command, resolve, { env, stdio: "ignore" })
    ok(lstatSync(lock).isFile())
    git("add", "--", lock)
    checkTree()
    git("diff", "--exit-code", "--quiet")
    deepStrictEqual(names("ls-files", "--others", "--exclude-standard"), [])
  }

  const fresh = mkdtempSync(join(temp, "forge-install-"))
  git("checkout-index", "--all", "--prefix=" + fresh + "/")
  execFileSync(command, frozen, { cwd: fresh, env, stdio: "ignore" })
  git("--work-tree=" + fresh, "diff", "--exit-code", "--quiet")
  deepStrictEqual(names("--work-tree=" + fresh, "ls-files", "--others", "--exclude-standard"), [])
}

function preview(cli) {
  ok(/^[a-f0-9]{40}$/.test(baseSha) && git("rev-parse", "HEAD").toString().trim() === baseSha)
  git("read-tree", baseSha)
  checkTree()
  git("diff", "--quiet")
  deepStrictEqual(names("ls-files", "--others"), [])

  const pin = JSON.parse(readFileSync("package.json")).packageManager
  const [, manager, version] = /^(pnpm|npm|yarn|bun)@([^+]+)(?:\+sha(?:224|256|384|512)\.[a-f0-9]+)?$/.exec(pin)
  ok(stable.test(version))
  const files = names("ls-files")
  deepStrictEqual(files.filter(path => locks.includes(path)), [managers[manager].lock])

  const check = update(cli, "--check")
  if (check.status === "refused") return check
  if (!check.pending) return { status: "clean" }

  const dry = update(cli, "--dry-run")
  deepStrictEqual(dry.changes, check.changes)
  const expected = expectedPaths(dry.changes)
  if (!expected.size) return { status: "clean" }

  deepStrictEqual(update(cli).changes, dry.changes)
  const paths = stageChanges(expected)
  deepStrictEqual(JSON.parse(readFileSync("package.json")).packageManager, pin)
  if (paths.length === 1 && paths[0] === ".forge/manifest.json") {
    const previous = JSON.parse(git("show", baseSha + ":" + paths[0]))
    const current = JSON.parse(readFileSync(paths[0]))
    if (isDeepStrictEqual({ ...previous, cliVersion: current.cliVersion }, current)) return { status: "clean" }
  }

  verifyInstall(needsRefresh(paths), manager, version)
  const patch = git(...diff, "--full-index", "--binary")
  writeFileSync(join(output, "patch.diff"), patch)
  return { status: "changed", paths: names(...diff, "--name-only"), patchSha256: digest(patch) }
}

function prepare(cli) {
  const result = preview(cli)
  writeFileSync(join(output, "result.json"), JSON.stringify({ version: 1, baseSha, ...result }))
}
