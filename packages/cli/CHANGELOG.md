## 0.3.0

_December 18, 2026_

### ✨ New

- **Cloudflare Workers for Hono** ([#885](https://github.com/ryuudotgg/forge/pull/885))\
  Run `forge add cloudflare-api` to preview and deploy a stateless Hono API on Cloudflare Workers. Node and Workers share the routes in `apps/server/src/app.ts`.
- **File ownership** ([#881](https://github.com/ryuudotgg/forge/pull/881))\
  Run `forge inspect [path]` to see which addons contribute to a file, whether it has changed, and how Forge handles your edits. Omit the path to list all tracked files or add `--json` for scripts.
- **Fly.io deployment for Hono** ([#893](https://github.com/ryuudotgg/forge/pull/893))\
  Select `docker-api` and `fly-api` to generate `fly.toml` for a Hono API. The project README explains how to name the app, set secrets, deploy and roll back.
- **Import a Forge config** ([#880](https://github.com/ryuudotgg/forge/pull/880))\
  Open a local `forge.json` in Stack Builder to change your stack and download the updated config. Your file stays in the browser.
- **Local project checks** ([#896](https://github.com/ryuudotgg/forge/pull/896))\
  `forge doctor` checks local setup and suggests fixes without changing the project.
- **Local services with Docker Compose** ([#879](https://github.com/ryuudotgg/forge/pull/879))\
  Run `forge add local-services` to generate a Docker Compose file for local PostgreSQL, Redis with `redis-cache`, or both. The generated README explains how to connect, start and stop the services, and keep or delete their data.
- **Railway for Hono APIs** ([#888](https://github.com/ryuudotgg/forge/pull/888))\
  Add `railway-api` alongside `docker-api` to build your Hono API from the repository root on Railway. Forge writes `railway.json` and adds deployment and rollback instructions to your README.
- **Share a stack link** ([#883](https://github.com/ryuudotgg/forge/pull/883))\
  Use Share Stack Link in Stack Builder to copy a link to your stack choices and ports. The link omits project, recipe and app names, the slug and the path.
- **Update previews as patches** ([#889](https://github.com/ryuudotgg/forge/pull/889))\
  `forge update --diff` shows the text changes Forge would make without writing files. Add `--json` to get the patch, the files Forge keeps, and the paths it omits with a reason for each.
- **Expo build profiles** ([#907](https://github.com/ryuudotgg/forge/pull/907))\
  Run `forge add expo-eas` to generate `apps/mobile/eas.json` with profiles for internal previews and production builds on iOS and Android.
- **File ownership** ([#901](https://github.com/ryuudotgg/forge/pull/901))\
  Run `forge detach .vscode/settings.json` to keep your settings while Forge updates extension recommendations. Commit `.forge/lock.json` to share the decision. Older Forge versions cannot update a project after its first detachment.
- **Manual deployments from GitHub Actions** ([#912](https://github.com/ryuudotgg/forge/pull/912))\
  With `github-ci` and one deployment provider installed, run `forge add github-deploy` to deploy from the default branch after root checks pass. Expo projects build an Android preview. Set up required reviewers and credentials in the `production` environment before the first run.
- **Updates for selected addons** ([#904](https://github.com/ryuudotgg/forge/pull/904))\
  Use `forge update --only vscode` to update VS Code files and leave other addons pending. Repeat `--only` to select more addons. Forge records shared package keys in lock format 6, which older CLIs cannot read. If Forge cannot verify ownership, run a full `forge update` first. Forge saves one patch per file, so an older patch for a shared manifest may still include changes you accepted.

### 🎨 Improved

- **Forge documentation** ([#890](https://github.com/ryuudotgg/forge/pull/890))\
  The docs now include searchable command and config references, guides for existing projects and updates, and a redesigned Stack Builder.

## 0.2.1

_December 17, 2026_

### 🎨 Improved

- **Faster project writes** ([#873](https://github.com/ryuudotgg/forge/pull/873))\
  Forge spends less time resolving file paths when you run `create`, `add`, `remove` or `update`.

## 0.2.0

_December 16, 2026_

### 🚨 Heads up

- **Web app names and project titles** ([#844](https://github.com/ryuudotgg/forge/pull/844))\
  Choose a different web app name if your config uses `build`, `coverage`, `dist` or `out`. Forge now rejects those names because Git ignores the app directory. Quotes, braces and angle brackets in project names now appear as text in page titles and headings.

### ✨ New

- **Existing pnpm workspaces** ([#842](https://github.com/ryuudotgg/forge/pull/842))\
  Run `forge init --config mapping.json` to register existing Next.js and Hono packages. Forge records the mapping in `.forge/` and leaves your apps and dependencies untouched. You can add VS Code settings at the workspace root with `forge add vscode`.
- **Production environment check** ([#843](https://github.com/ryuudotgg/forge/pull/843))\
  Run `forge add production-check` to add `pnpm check:production`. It checks required settings offline and lists missing or invalid keys by module without printing their values.
- **Weekly Forge updates** ([#840](https://github.com/ryuudotgg/forge/pull/840))\
  Select `github-updates` or run `forge add github-updates` to check for updates every week with GitHub Actions. Forge opens a pull request for verified changes or an issue when you need to update locally.
- **Docker image for Hono** ([#854](https://github.com/ryuudotgg/forge/pull/854))\
  Run `forge add docker-api` to build a non-root API image for a pnpm project with TanStack Router and Hono. Use it without auth and storage or with Better Auth, Drizzle and PostgreSQL.
- **Elysia API server** ([#851](https://github.com/ryuudotgg/forge/pull/851))\
  Run `forge create --backend elysia` to generate a Node.js API for TanStack Router and Next.js clients. You can add tRPC or oRPC and use Better Auth for email and password sign-in.
- **GitHub CI for adopted workspaces** ([#848](https://github.com/ryuudotgg/forge/pull/848))\
  Run `forge add github-ci` in an adopted pnpm workspace to run your existing root scripts in GitHub Actions. The workflow uses your pnpm pin, `.nvmrc`, and committed lockfile. It runs whichever of `check`, `check:ws`, `typecheck`, and `test` you define.
- **Local JSON addons** ([#850](https://github.com/ryuudotgg/forge/pull/850))\
  Preview a local addon with `forge add --from ./addon.json --dry-run`. Confirm its SHA-256 to import text files under `tooling/addons` without installing a package or running publisher code.
- **Vercel settings for Next.js** ([#852](https://github.com/ryuudotgg/forge/pull/852))\
  Run `forge add vercel-web` to write `vercel.json` for one Next.js app in a pnpm workspace. For a new project, pass `--addon vercel-web` to `forge create`. The project README lists the Vercel settings and required environment variables.
- **WorkOS AuthKit for Next.js** ([#853](https://github.com/ryuudotgg/forge/pull/853))\
  Use `--auth workos` or `forge add workos` to add hosted sign-in and a protected `/account` page to one self-hosted Next.js app without a database or RPC.
- **Addons from npm** ([#859](https://github.com/ryuudotgg/forge/pull/859))\
  Use `forge add --from npm:@scope/name@1.0.0 --dry-run --json` to preview a data-only addon. Confirm its descriptor with `--sha256` and use `--replace` to upgrade. Forge runs no package scripts and keeps a copy for offline updates.
- **Redis cache for Hono** ([#860](https://github.com/ryuudotgg/forge/pull/860))\
  Run `forge add redis-cache` to add a Redis client and a typed cache example to your Hono server. Set `REDIS_URL` in production. If Redis is unavailable, the example loads fresh data.

### 🎨 Improved

- **Biome 2.6.11** ([#838](https://github.com/ryuudotgg/forge/pull/838))\
  Forge now pins `@biomejs/biome` to `2.6.11` in projects that use Biome.
- **Tests in generated GitHub CI** ([#834](https://github.com/ryuudotgg/forge/pull/834))\
  GitHub CI runs the root `test` script with your package manager when you define one. You can add or remove the script without regenerating the workflow.
- **Project recipes** ([#849](https://github.com/ryuudotgg/forge/pull/849))\
  Forge Docs includes starting configs for Next.js, TanStack Router and Expo. Open each recipe in Stack Builder or follow the examples to edit a starter, upgrade CI and resolve an update conflict.

### 🐛 Fixed

- **Expo fingerprinting** ([#836](https://github.com/ryuudotgg/forge/pull/836))\
  Expo projects using pnpm now resolve a patched version of `minimatch` for `@expo/fingerprint`.
- **Update checks on fresh checkouts** ([#835](https://github.com/ryuudotgg/forge/pull/835))\
  When only the root `.env` file is missing, `forge update --check` now reports that the project is up to date. Run `forge update` to create the file locally.
- **Generated formatting and Expo dependencies** ([#861](https://github.com/ryuudotgg/forge/pull/861))\
  Forge wraps long imports and page headings so projects with longer names pass Biome and Oxc. Expo projects using NativeWind install compatible versions of `react-native-css` and `@react-native/metro-config`.

## 0.1.1

_December 14, 2026_

### 🐛 Fixed

- **README on npm** ([#830](https://github.com/ryuudotgg/forge/pull/830))\
  The npm package now includes the Forge README with install commands and a live version badge.

## 0.1.0

_December 14, 2026_

### ✨ New

- **Forge CLI** ([#828](https://github.com/ryuudotgg/forge/pull/828))\
  Run `pnpm dlx @ryuugg/forge` to create a TypeScript monorepo for web or mobile. Choose your stack in the wizard or pass a JSON config. Use `forge add` and `forge remove` to change your setup, and `forge update --dry-run` to preview changes to generated files.
