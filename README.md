<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.ryuu.gg/DargW5gB3W5Z.png">
    <source media="(prefers-color-scheme: light)" srcset="https://cdn.ryuu.gg/EWwq3GD8sJH3.png">
    <img alt="Ryuu's Forge" src="https://cdn.ryuu.gg/EWwq3GD8sJH3.png" width="160">
  </picture>
</p>

<p align="center">
  An all-in-one starter for your next big thing.
</p>

<p align="center">
  <a href="https://github.com/ryuudotgg/forge">GitHub</a>
  ·
  <a href="https://forge.ryuu.gg/">Docs</a>
  ·
  <a href="https://forge.ryuu.gg/builder/">Stack Builder</a>
  ·
  <a href="https://github.com/ryuudotgg/forge/releases">Releases</a>
  ·
  <a href="https://github.com/ryuudotgg/forge/issues">Issues</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ryuugg/forge">
    <img src="https://img.shields.io/npm/v/@ryuugg/forge?style=for-the-badge&labelColor=000000&color=CB3837" alt="npm version">
  </a>
  <a href="https://github.com/ryuudotgg/forge/blob/main/LICENSE.md">
    <img src="https://img.shields.io/github/license/ryuudotgg/forge?style=for-the-badge&labelColor=000000" alt="MIT License">
  </a>
  <a href="https://discord.gg/YaarU42KxQ">
    <img src="https://img.shields.io/discord/1131068064637649048?style=for-the-badge&labelColor=000000&color=5865F2&label=Discord" alt="Discord Community">
  </a>
</p>

> **Note**: This project is still a work in progress. 🚧

## What is Ryuu's Forge?

Ryuu's Forge is a CLI that scaffolds a TypeScript monorepo from the frameworks, addons, and tooling you pick, then adds, removes, and updates them as your project and Forge change.

## 🚀 Getting Started

### Install

Run Forge with your package manager in the directory that should hold your project. On Windows, run Forge inside WSL.

```bash
pnpm dlx @ryuugg/forge
# or
npx @ryuugg/forge
# or
bunx @ryuugg/forge
```

You can also build Forge from source with Git, Node.js, and pnpm at the versions in [.nvmrc](https://github.com/ryuudotgg/forge/blob/main/.nvmrc) and [package.json](https://github.com/ryuudotgg/forge/blob/main/package.json).

```bash
git clone https://github.com/ryuudotgg/forge.git
cd forge
pnpm install
pnpm build --filter=@ryuugg/forge
node packages/cli/dist/index.mjs --help
```

Then run `node /path/to/forge/packages/cli/dist/index.mjs` in the directory that should hold your project.

The rest of this README writes `forge` for either way of running it. `create` is the default command, so a bare `forge` launches the wizard, which walks you through your framework, addons, and tooling.

### Hosted sign-in with WorkOS

Use WorkOS AuthKit for hosted sign-in and sign-out in a single Next.js app. The app hosts its own backend and uses no database, ORM, or RPC provider.

```bash
forge create --name workos-demo --web nextjs --backend self --auth workos --database none --orm none --rpc none --yes
```

Manage sign-in methods in WorkOS. The `authMethods` and `authPlugins` options apply only to Better Auth. Follow the generated README to configure the callback and sign-out URLs in WorkOS. Visit `/account` to sign in.

### Secondary web apps

The wizard can add web apps with separate names and frameworks. For flags, repeat
`--web`: a bare framework selects the primary app, which defaults to `apps/web`.
Use `--web-name` or `webName` in a config file to change its name. `name=framework`
adds an app at `apps/<name>`, and `name=framework+client` adds one that calls
your API.

```bash
forge --web tanstack-router --web admin=nextjs+client
```

An API client is a secondary app with `client: true` on its `webApps` entry, set
by `+client`, by the wizard's API client question, or by `forge add` with
`--client`. Forge wires it to call the API host:

- An RPC client and its provider for tRPC or oRPC, when you picked one.
- A Better Auth client in the app's `lib/auth-client.ts`, when you picked Better Auth.
- An API URL variable, `NEXT_PUBLIC_SERVER_URL` for Next.js or `VITE_SERVER_URL` for the Vite frameworks, defaulting to the API host's local origin.
- CORS trust: the app's local origin goes into `WEB_URLS`, which the API host's CORS rules and Better Auth's trusted origins read.

Apps without `client: true` get none of this. Forge writes `.env` once and never
edits it, so `forge add nextjs --name admin --client` prints the origin to add to
`WEB_URLS` in `.env` instead, and `forge remove admin` prints the one to drop.

### Commands

| Command                   | What it does                                                |
| ------------------------- | ----------------------------------------------------------- |
| `forge` (`create`)        | Forge a new project from a framework, template, and addons. |
| `forge init`              | Map existing Next.js and Hono packages in a pnpm workspace. |
| `forge add [addon-id]`    | Add an addon to your project.                               |
| `forge remove [addon-id]` | Remove an addon from your project.                          |
| `forge update`            | Reconcile your installed addons and templates.              |
| `forge list [query]`      | Browse the Forge catalog.                                   |
| `forge info <id>`         | Show details for a catalog entry.                           |
| `forge inspect [path]`    | Show who contributes to a file and how Forge handles edits. |
| `forge detach <path>`     | Permanently stop managing one generated file.               |
| `forge doctor`            | Check the local project setup and suggest fixes.            |
| `forge schema`            | Print the create config as a JSON Schema.                   |

### Check local setup

Run `forge doctor` at the project root. It checks Forge state, module settings, Node.js, package manager declarations, peer dependencies and required local environment variables. It reads local files without running scripts, contacting a registry or changing the project. In an adopted workspace it checks only recorded root tooling.

Forge skips absent optional peers. An installed peer outside its supported range produces a warning if optional and an error if required.

Forge checks the process environment by default. Run `forge doctor --env-file .env` to fill missing keys from a project file of at most 256 KiB. Process values win, including empty strings. Forge reports key names and never prints their values. If you launch the entry point with Node directly, use `node -- dist/index.mjs doctor --env-file .env` so Node leaves the file for Forge to validate.

`forge doctor --json` returns `forgeDoctorVersion: 1` and a `findings` array. Each finding has a `code`, `severity`, `path`, `message` and suggested `action`. An `unverified` warning means local metadata couldn't establish compatibility. The command exits 0 for a clean report or warnings alone, 2 for errors in the report and 1 for an invalid invocation.

### Check file ownership

Run `forge inspect apps/web/package.json` from the project root to see which definitions contribute to the file, where they are installed, and how Forge treats edits. Omit the path to list all tracked files. Forge only reports an unmanaged file when you ask for it by path.

`forge inspect --json` returns `forgeInspectVersion: 1` and a `files` array sorted by relative path. Each entry has a `path`, sorted `contributors` and `targets` (`project` or `module:<id>`), a `policy` (`managed`, `shared`, `starter`, `user`, or `unmanaged`), and a `status`. Forge compares file bytes with its saved hash and reports `unchanged`, `modified`, or `missing`. Without a comparison, it reports `unknown`.

Inspection compares bytes, so adding a UTF-8 byte order mark counts as a change even when `forge update --check` ignores it. The lockfile groups files that Forge writes only once with other managed files. Use `forge update --dry-run` to see what Forge would write.

### Detach a generated file

To keep your own VS Code settings while Forge updates extension recommendations, run `forge detach .vscode/settings.json` from the project root. The file stays exactly as you left it. If you delete it later, Forge leaves it missing, even after you remove and add `vscode` again.

Preview with `forge detach .vscode/settings.json --dry-run --json`. The `detached` array lists the path on the first run and is empty on a repeat. After applying, commit `.forge/lock.json`. The first detach requires everyone working on the project to use a Forge version that supports detachment. Check with `forge inspect --json` for `"policy": "user"` and `"detached": true`.

Only existing standalone files with one built-in contributor qualify. You can't detach a shared file, part of a starter group, an imported file, Forge metadata or a file in an adopted workspace.

### Import a local addon

In a project created by Forge, save a UTF-8 descriptor as `addon.json`.

```json
{
  "schemaVersion": 1,
  "name": "@acme/guide",
  "version": "1.0.0",
  "files": { "guide.md": "Hello" }
}
```

Run `forge add --from ./addon.json --dry-run --json` to see the SHA-256 and output paths.
Review the descriptor before you confirm. Run `forge add --from ./addon.json` in a terminal
or pass `--sha256 <digest>` with the value from `addon.sha256`. Forge writes
`tooling/addons/acme/guide/guide.md` and saves the descriptor in `.forge/addons/` for offline use.
Commit the saved descriptor with the Forge state.

Descriptors can contain only the four fields above and must fit in 256 KiB.
Use a lowercase scoped name, an exact stable version, and at least one text file.
Paths must be relative and end in `.md`, `.txt`, or `.json`. Forge rejects hidden paths,
symlinks, package manifests, lockfiles, and `forge.json`. It runs no addon code.

Inspect the installed version with `forge info @acme/guide`. To change it, repeat
the import with `--replace` and confirm the new digest. Run `forge remove @acme/guide`
to remove the addon. Both commands stop if you edited an owned file.

If a file changes into a directory or vice versa, remove the addon before importing
the new version. Forge leaves directories in place. If a directory blocks a new file,
check its contents and remove it only if empty. For a descriptor under a symlinked
directory, pass its real path.

### Import an addon from npm

Use a scoped package and an exact stable version from the public npm registry.
The package must include the same descriptor format as a local addon, named
`forge-addon.json` at the package root. Its name and version must match the package.

```sh
forge add --from npm:@acme/guide@1.0.0 --dry-run --json
forge add --from npm:@acme/guide@1.0.0 --sha256 <reviewed-digest>
```

Replace the example pin with your package. Review the exact JSON text in `addon.descriptor`
and confirm its SHA-256 from `addon.sha256`. Forge checks
npm's SHA-512 integrity, reads the archive in memory, and runs no package scripts.
It never adds the package as a dependency. The download limit is 5 MiB.
Use a gzip compressed USTAR archive of regular files that expands to at most 16 MiB.
Start each archive path with `package/`. Paths over 100 bytes must split at a
slash into a prefix of up to 155 bytes and a name of up to 100 bytes.
Use ASCII letters, digits, dots, underscores, hyphens, `@`, and `+` in each path component.
Forge rejects links, duplicate names, directory entries, and extended headers.

To upgrade, preview the newer pin with `--replace --dry-run --json`.
Compare `addon.previous` with the proposed version and review `addon.added`,
`addon.edited`, and the top-level `removed` list. Repeat the command with `--replace --sha256 <reviewed-digest>`.
Forge refuses downgrades and changes to a published version. Remove the addon
before switching between local and npm sources. Commit the saved descriptor
with the Forge state. `forge update` uses that copy offline.

[Try the private example locally](https://github.com/ryuudotgg/forge/tree/main/tests/scenarios/fixtures/guide-addon).

### Adopt an existing pnpm workspace

In the workspace root, save the packages you want Forge to recognize in `mapping.json`.

```json
{
  "modules": [
    { "path": "clients/site", "framework": "nextjs" },
    { "path": "services/api", "framework": "hono" }
  ]
}
```

Each path must point to a separate workspace package with a unique name and a direct dependency on `next` or `hono`. Preview the two state files with `forge init --config mapping.json --dry-run`. Run `forge init --config mapping.json` to record the mapping in `.forge/`. Repeating the same command leaves it unchanged.

Forge leaves your apps and dependencies alone. You can add either or both of these addons at the workspace root. Forge refuses to take over existing files.

- Run `forge add vscode` to add editor settings and extension recommendations.
- Run `forge add github-ci` to run your root scripts in GitHub Actions. Pin pnpm in the root `package.json` with `packageManager`, specify Node.js in `.nvmrc`, and commit `pnpm-lock.yaml`. Define at least one of `check`, `check:ws`, `typecheck`, or `test`. Each run installs with the frozen lockfile and runs the supported scripts it finds.

### Non-interactive

Skip the prompts by pointing Forge at a JSON config file:

```bash
forge --config forge.json
```

A config file only needs a name:

```json
{ "name": "Acme" }
```

Every key you leave out takes the answer the wizard gives when you press Enter, which is also what `--yes` takes. Set a key to `none`, or a list to `[]`, to leave that part out:

```json
{ "name": "Acme", "database": "none", "addons": [] }
```

`forge schema` prints these keys as a JSON Schema (draft 2020-12). Save it as `forge.schema.json` and add `"$schema": "./forge.schema.json"` to the config file, and your editor checks the file as you write it.

Pass `--no-install` to skip dependency installation and `--no-git` to skip Git initialization. Flags work too. `forge --name acme --web nextjs --yes` takes the wizard's default for every value you don't pass, and a choice flag takes `none` where the key does. Without a terminal and without `--yes`, Forge never prompts: it exits 1 with a sentence naming the flag to pass. A failed install or Git step keeps the project, prints a warning, and exits 1.

Config files accept these top level keys. Unknown keys are rejected. Choice values take an ID or display name, and `forge schema` lists the IDs.

| Key                    | Value                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                 | Project name, any text up to 214 characters.                                                                                                                        |
| `slug`                 | Package scope for the project, a valid unscoped npm package name. Made from the name when you leave it out.                                                         |
| `path`                 | Directory for the project, relative and inside the working directory. ./ and the slug when you leave it out.                                                        |
| `runtime`              | JavaScript runtime. Takes `Node.js`.                                                                                                                                |
| `packageManager`       | Package manager. Takes `pnpm`, `npm`, `Yarn`, or `Bun`.                                                                                                             |
| `catalogs`             | How pnpm Catalogs share dependency versions. Scoped keeps one catalog per group, and none writes versions inline. Requires pnpm. Takes `flat`, `scoped`, or `none`. |
| `linter`               | Linter and formatter. Takes `biome`, `oxc`, or `none`.                                                                                                              |
| `platforms`            | Platforms to support. Must include the platform of every framework you set. A list of `web` or `mobile`.                                                            |
| `web`                  | Primary web framework. Takes `nextjs`, `react-router`, `tanstack-router`, or `tanstack-start`.                                                                      |
| `webName`              | Primary web app name.                                                                                                                                               |
| `webApps`              | Secondary web apps, each an object with a name no other web app uses, a framework, and an optional client boolean and port number. An empty list leaves it out.     |
| `desktop`              | Desktop framework, for when the desktop platform arrives. Takes `electron` or `tauri`.                                                                              |
| `mobile`               | Mobile framework. Takes `expo`.                                                                                                                                     |
| `backend`              | Backend framework, or the same app as the web framework. Takes `self`, `hono`, `elysia`, `fastify`, `express`, or `none`.                                                     |
| `rpc`                  | RPC provider. Takes `trpc`, `orpc`, or `none`.                                                                                                                      |
| `database`             | Database. Takes `mysql`, `postgresql`, `sqlite`, or `none`.                                                                                                         |
| `orm`                  | ORM. Takes `drizzle`, `prisma`, or `none`.                                                                                                                          |
| `databaseProvider`     | Hosting provider for the database. Takes `planetscale`, `neon`, `nile`, `supabase`, `prisma-postgres`, `turso`, or `none`.                                          |
| `authentication`       | Authentication provider. Takes `better-auth`, `workos`, or `none`.                                                                                                   |
| `authMethods`          | Sign in methods. Requires Better Auth. A list of `email-password`, `google`, `apple`, `passkey`, `email-otp`, or `magic-link`.                                      |
| `authPlugins`          | Better Auth plugins. Requires Better Auth. A list of `two-factor`, `username`, `admin`, `organization`, or `polar`. An empty list leaves it out.                    |
| `style`                | Web styling framework. Takes `tailwind` or `none`.                                                                                                                  |
| `nativeStyleFramework` | Mobile styling framework. Takes `nativewind` or `none`.                                                                                                             |
| `uiLibrary`            | Primitive library for the shared UI components. Takes `base-ui` or `radix`.                                                                                         |
| `addons`               | Optional addons. A list of `cloudflare-api`, `commitlint`, `docker-api`, `expo-eas`, `fly-api`, `github-ci`, `github-deploy`, `github-updates`, `lefthook`, `local-services`, `production-check`, `railway-api`, `redis-cache`, `shared`, `vercel-web`, `vitest`, `vscode`, or `worker`. An empty list leaves it out. |
| `emailProvider`        | Email provider. Takes `resend`, `postmark`, `smtp`, or `none`.                                                                                                      |
| `installDeps`          | Whether to install dependencies.                                                                                                                                    |
| `gitInit`              | Whether to initialize Git, or the message for its first commit.                                                                                                     |

### Deploy from GitHub Actions

With `github-ci` and one deployment provider installed, run `forge add github-deploy`. Protect the `production` environment with required reviewers and restrict it to the default branch before adding credentials. Follow the generated README to run **Deploy** manually. Expo projects build an Android preview without submitting to a store.

### Run the Hono API on Cloudflare Workers

Wrangler requires Node.js 22.19.0 or later. Run `forge add cloudflare-api` in a pnpm project with one TanStack Router app and a stateless Hono API. Leave out RPC, auth, storage, email, Redis, Docker API and the standalone worker.

Run `pnpm install`, then open `apps/server`. Run `pnpm dev` for Node or `pnpm preview:worker` for a local Worker. Both use the routes in `src/app.ts`. Check the Worker name in `wrangler.jsonc` before you publish with `pnpm deploy:worker`.

### Run the Hono API in Docker

Run `forge add docker-api` in a pnpm project with one TanStack Router app and Hono. Use either no authentication or database, or Better Auth with Drizzle and PostgreSQL. Leave RPC, workers, email and hosted database providers off. Forge has pinned Debian slim images for Node 22.24.0, 24.24.0 and 26.15.0.

Use Docker with BuildKit enabled. Commit `pnpm-lock.yaml` and run `docker build -f Dockerfile.api -t forge-api-test .`. The image runs the API as the `node` user. The generated README lists the runtime variables and the health check. Keep credentials out of the build context and pass them at runtime.

### Deploy the Hono API to Fly.io

Run `forge add fly-api` after `forge add docker-api`, or pass `--addon docker-api --addon fly-api` when you create the project. Choose only one deployment provider.

Forge writes `fly.toml` at the repository root. Fly.io builds `Dockerfile.api`, redirects HTTP to HTTPS and checks `GET /` on the API port. Follow the generated README to choose an app name, set secrets, deploy and roll back.

### Deploy the Hono API to Railway

Run `forge add railway-api` after `forge add docker-api`, or pass `--addon docker-api --addon railway-api` when you create the project. Choose only one deployment provider.

Forge writes `railway.json` at the repository root. Use that directory as the service root. Railway builds `Dockerfile.api` and checks `GET /` on the port it assigns. Follow the generated README to set service variables, deploy manually and roll back.

### Run local services with Docker Compose

Run `forge add local-services` or pass `--addon local-services` during creation. Forge writes `compose.yaml` for PostgreSQL when you choose no database provider and for Redis when you select `redis-cache`. You can run local Redis alongside a hosted database. Forge leaves startup to you.

Set the connection values in the root `.env` as described in your generated README. Run `docker compose up -d --wait`, then check `docker compose ps`. The services listen on loopback ports 5432 and 6379 by default. Set `POSTGRES_PORT` or `REDIS_PORT` and update the corresponding URLs to use other ports.

Run `docker compose down` before `forge remove local-services`. Named volumes keep the data. Only use `docker compose down --volumes` if you want to delete it.

### Cache values on the Hono server

Run `forge add redis-cache` in a Node.js project with Hono, or pass `--addon redis-cache` when you create it. Set `REDIS_URL` in the root `.env` for local development and in the server environment for production. Use `redis://127.0.0.1:6379` for local Redis or `rediss://` for TLS. Keep credentials out of the client and `.env.example`.

Import `cachedExample` from `apps/server/src/cache-example.ts` in server code. The helper calls your loader on a miss or when Redis is unavailable. It adds no route. Use a separate namespace for each set of keys.

```ts
const title = await cachedExample(
	{ namespace: "articles", key: id, ttlSeconds: 60 },
	() => loadTitle(id),
);
```

In development, omit `REDIS_URL` to run without a cache. Production requires the URL. The optional `production-check` addon checks its format offline. Removing `redis-cache` leaves your local `.env` and Redis data intact.

### Configure Expo for EAS Build

Run `forge add expo-eas` in a project with an Expo app, or pass `--addon expo-eas` when you create one. Forge writes `apps/mobile/eas.json` with an internal `preview` profile and a `production` profile for store builds on iOS and Android.

Work from `apps/mobile` with the EAS CLI version in `eas.json`. In `app.json`, set `expo.owner`, `expo.ios.bundleIdentifier` and `expo.android.package`. Run `eas login`. If the app is unlinked, use `eas init --id <project-id>` to link your existing EAS project.

Set `EXPO_PUBLIC_SERVER_URL` to your API's HTTPS URL in the preview and production environments in the Expo dashboard. Keep credentials out of public values. Run `eas build --profile preview --platform all` for internal builds. Use `--profile production` for store builds. EAS increments production build numbers without submitting the app.

### Configure Next.js for Vercel

Run `forge add vercel-web` in a pnpm project with one self-hosted Next.js app. For a new project without auth or a database, run `forge create --yes --name demo --web nextjs --rpc none --database none --addon vercel-web`. Repeat `--addon` for each addon you want.

Choose no auth and no database, or use Better Auth with Drizzle and PostgreSQL. Leave out RPC, workers, mobile apps and separate APIs.

Forge writes `vercel.json` in the app directory. Set Vercel's Root Directory to that directory (usually `apps/web`) and include files outside it. Commit `pnpm-lock.yaml` and use the pnpm version pinned by the workspace. For the auth stack, set `APP_ORIGIN`, `AUTH_SECRET`, `DATABASE_URL`, `DATABASE_DIRECT_URL` and any required email settings in Vercel. Forge also writes these instructions to the project README until you edit it. Forge does not link an account or deploy the app.

### Check production settings

Run `forge add production-check` in a project with one Next.js or TanStack Router app backed by Hono, or one self-hosted Next.js app. Both setups can include a worker.

Supply your deployment environment and run `pnpm check:production` from the project root. The command ignores local `.env` files. It exits with code 1 and lists each module and missing or invalid required key without printing values. A successful check covers required settings only. It does not build the project or contact services.

For pnpm projects, the addon disables automatic dependency installation before scripts and automatic pnpm version switching across the workspace. Run `pnpm install` explicitly when dependencies change. To bypass package managers that load local environment files, run `node scripts/check-production.mjs` directly.

### Flags

Every flag, and the commands that take it. A flag that sets a config key takes the values the key table lists.

| Flag                  | Commands                                                | What it does                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-h`, `--help`        | Every command                                           | Prints the help, which lists each command's flags.                                                                                                                                                                                                                                  |
| `-v`, `--version`     | Every command                                           | Prints the version of Forge.                                                                                                                                                                                                                                                        |
| `--env-file`          | `doctor`                                                | Reads additional local settings from a project file.                                                                                                                                                                                                                                |
| `--kind`              | `list`                                                  | Lists only one kind of entry: `addon`, `framework`, or `template`.                                                                                                                                                                                                                  |
| `-c`, `--config`      | `create`, `init`                                        | Reads create options or an init mapping from a JSON file.                                                                                                                                                                                                                           |
| `--name`              | `create` and `add`                                      | Sets `name`. With `forge add <framework>`, it names the new web app.                                                                                                                                                                                                                |
| `--path`              | `create`                                                | Sets `path`.                                                                                                                                                                                                                                                                        |
| `--runtime`           | `create`                                                | Sets `runtime`.                                                                                                                                                                                                                                                                     |
| `--package-manager`   | `create`                                                | Sets `packageManager`.                                                                                                                                                                                                                                                              |
| `--catalogs`          | `create`                                                | Sets `catalogs`.                                                                                                                                                                                                                                                                    |
| `--linter`            | `create`                                                | Sets `linter`.                                                                                                                                                                                                                                                                      |
| `--web`               | `create`                                                | Sets `web` and `webApps`. Repeat it per app, as shown under Secondary web apps.                                                                                                                                                                                                     |
| `--web-name`          | `create`                                                | Sets `webName`.                                                                                                                                                                                                                                                                     |
| `--desktop`           | `create`                                                | Sets `desktop`, for when the desktop platform arrives.                                                                                                                                                                                                                              |
| `--mobile`            | `create`                                                | Sets `mobile`.                                                                                                                                                                                                                                                                      |
| `--backend`           | `create`                                                | Sets `backend`.                                                                                                                                                                                                                                                                     |
| `--rpc`               | `create`                                                | Sets `rpc`.                                                                                                                                                                                                                                                                         |
| `--database`          | `create`                                                | Sets `database`.                                                                                                                                                                                                                                                                    |
| `--orm`               | `create`                                                | Sets `orm`.                                                                                                                                                                                                                                                                         |
| `--database-provider` | `create`                                                | Sets `databaseProvider`.                                                                                                                                                                                                                                                            |
| `--auth`              | `create`                                                | Sets `authentication`.                                                                                                                                                                                                                                                              |
| `--style`             | `create`                                                | Sets `style`.                                                                                                                                                                                                                                                                       |
| `--native-style`      | `create`                                                | Sets `nativeStyleFramework`.                                                                                                                                                                                                                                                        |
| `--addon`             | `create`                                                | Sets `addons`. Repeat it for each addon.                                                                                                                                                                                                                                            |
| `--email`             | `create`                                                | Sets `emailProvider`.                                                                                                                                                                                                                                                               |
| `--no-install`        | `create` and `add`                                      | Sets `installDeps` to false. With `forge add`, it skips the install and reformat when the addon replaces your linter.                                                                                                                                                               |
| `--no-git`            | `create`                                                | Sets `gitInit` to false.                                                                                                                                                                                                                                                            |
| `--from`              | `add`                                                   | Reads a local JSON descriptor or an exact npm pin.                                                                                                                                                                                                                                  |
| `--sha256`            | `add`                                                   | Confirms the exact descriptor bytes for `--from`.                                                                                                                                                                                                                                   |
| `--replace`           | `add`                                                   | Allows `--from` to replace an installed addon after you confirm the new digest.                                                                                                                                                                                                     |
| `--client`            | `add`                                                   | Marks the web app that `forge add <framework>` creates as an API client.                                                                                                                                                                                                            |
| `--keep-user`         | `add`, `remove`, and `update`                           | Keeps your value in each conflicted cell while applying Forge's other changes. Imported addons reject this flag.                                                                                                                                                                    |
| `--accept-forge`      | `add`, `remove`, and `update`                           | Takes Forge's value in each conflicted cell and overwrites conflicting files. It removes files even if you edited them. Imported addons reject this flag.                                                                                                                           |
| `--dry-run`           | `init`, `add`, `remove`, `detach`, and `update`         | Prints the files the command would write, remove, and move without writing anything, or the conflict that would stop it. A linter switch can't be previewed, since it also installs dependencies and reformats your files.                                                          |
| `--only`              | `update`                                                | Updates all installed targets of the named addon. Repeat the flag to select more addons.                                                                                                                                                                                            |
| `--diff`              | `update`                                                | Prints a unified patch of safe text changes. Implies `--dry-run` and cannot be combined with `--check`.                                                                                                                                                                             |
| `--check`             | `update`                                                | Exits 2 when an update is waiting and 0 when the project is up to date, without writing anything.                                                                                                                                                                                   |
| `--yes`               | `create`, `add`, and `remove`                           | Answers for you where it can. `create` takes the default for every value you don't pass and never prompts. `add` never asks for a web app name and stops when `--name` is missing. `remove` takes the web app over an addon of the same name and stops when several web apps match. |
| `--json`              | `create` `init` `add` `remove` `update` `list` `info` `inspect` `detach` `doctor` | Prints one JSON document on stdout and never prompts. `list`, `info`, and `inspect` print it only when they succeed.                                                                                                                                                                            |

Each command accepts only its own flags, and `forge --help` lists them per command. Forge exits 0 when it's done, 2 when it stops on a conflict or an edited file and names the flag or edit that resolves it, and 1 for anything else. With `--json`, `create`, `init`, `add`, `remove`, `detach`, and `update` print a result holding `forgeResultVersion: 1`, `command`, `status` (`done`, `preview`, `refused` or `error`), the `written`, `removed` and `moved` paths, `conflicts`, `refusals`, `next` and `message`. `list` prints `forgeListVersion: 1` with its `entries`, and `info` prints `forgeListVersion: 1` with one `entry`. `inspect` prints `forgeInspectVersion: 1` with its `files`. Forge only adds fields within a JSON version.

## 🔄 Keeping a project current

Forge records the files it manages in `.forge/`. When a newer Forge changes what it would write, `forge update` brings your project in line. Commit your work first, so the update shows up as a diff you can review.

| Command                       | What it does                                                                                                                    | Up to date | Changes waiting | Conflicting value |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------- | ----------------- |
| `forge update --check`        | Reports whether an update is waiting, without writing anything.                                                                 | 0          | 2               | 2                 |
| `forge update --dry-run`      | Previews the files the update would write, remove, and move without writing anything, or names the conflict that would stop it. | 0          | 0               | 2                 |
| `forge update --diff`         | Prints a patch without writing files.                                                                                           | 0          | 0               | 2                 |
| `forge update`                | Applies the update, or stops on a conflict, names it, and writes nothing.                                                       | 0          | 0               | 2                 |
| `forge update --keep-user`    | Applies the update and keeps your value in each conflict.                                                                       | 0          | 0               | 0                 |
| `forge update --accept-forge` | Applies the update and takes Forge's value in each conflict.                                                                    | 0          | 0               | 0                 |

The last three columns are the exit status without a terminal, as in CI or with `--json`. They cover a project that matches what Forge would write, one where Forge would change values you haven't touched, and one where your edit and Forge's change set the same value differently, such as a dependency version you lowered by hand that Forge raises. In a terminal, `forge update` asks how to settle a conflicting value instead of stopping, then applies the update. A conflict it can't settle by asking, such as a file of yours where Forge would write a new one, still stops it. An update also counts as waiting when it would only take over a starter file you edited or decline a change to a file you edited, so `--check` can exit 2 while the update writes no file.

To preview one addon, run `forge update --only vscode --check`. To update it with GitHub CI, run `forge update --only vscode --only github-ci`. Other changes stay pending. If a key needs another addon, Forge tells you which ID to include. If Forge needs to migrate the project or lacks ownership records for a shared key, run `forge update` without `--only` first. Use `forge add --from` with `--replace` for imported addons.

To save a patch for review, run `forge update --diff > ../update.patch`. Forge lists moves, files it keeps, and omissions on stderr. For a folder move, the patch shows a deletion and an addition for each managed file and each regular file tracked by Git. Forge omits binary files, environment files, private state, and whole files that look like they contain credentials. Review the patch before sharing it. Run `forge update` to apply the full update and record it in Forge's state.

With `--diff --json`, a successful preview adds `patch`, `kept`, and `omitted` to the version 1 result. Each omission includes a path and a reason. If a conflict stops the preview, Forge hides the conflicting values and prints no patch.

Each file Forge writes follows one of three policies:

- Managed files, such as `package.json` and the config files, stay current. An update merges Forge's change with your edits. When the two touch the same value, Forge asks which to keep in a terminal, and otherwise stops until you pass `--keep-user` or `--accept-forge`. When Forge can't merge a file you edited, it keeps your version and saves its own change as a diff under `.forge/declined`.
- Starter files, such as the home page, the UI components, and the project README, are yours to change. Forge updates one only while it is untouched. Once you edit it, Forge leaves it alone for good, and deleting it is the way to get Forge's version back. Some starters only work together, such as the sign in screens and the email design. Editing one member hands the whole group to you, and Forge writes a deleted member back only while the rest of its group is untouched, so deleting every member gets the group back.
- Write once files, such as TanStack Router's `routeTree.gen.ts` and the email package's `src/custom.ts`, are written when Forge adds them and never updated. `.env` is yours from the start: Forge never records it and leaves an existing one alone, and only writes it when it is missing.

## ✨ Features

Every value below works today. Every project is strict TypeScript on Turborepo. `forge list` also shows what is announced and not built yet, under Coming Soon.

- **Package managers**: pnpm, npm, Yarn, and Bun.
- **Runtimes**: Node.js.
- **Web frameworks**: Next.js, React Router, TanStack Router, and TanStack Start.
- **Mobile frameworks**: Expo.
- **Backends**: Hono, Elysia, Fastify, and Express.
- **RPC**: tRPC and oRPC.
- **Databases**: MySQL, PostgreSQL, and SQLite.
- **ORMs**: Drizzle ORM and Prisma.
- **Database providers**: PlanetScale, Neon, Nile, Supabase, Prisma Postgres, and Turso.
- **Authentication**: Better Auth and WorkOS.
- **Sign in methods**: Email and password, Google, Apple, Passkey, Email OTP, and Magic link.
- **Auth plugins**: Two-factor, Username, Admin, Organization, and Polar.
- **Email providers**: Resend, Postmark, and SMTP.
- **Styling**: Tailwind CSS and NativeWind.
- **UI primitives**: Base UI and Radix UI.
- **Linters**: Biome and Oxc.
- **Addons**: Cloudflare API, commitlint, Docker API, Expo EAS, Fly.io API, GitHub CI, GitHub Deploy, GitHub Updates, Lefthook, Local Services, Production Check, Railway API, Redis Cache, Shared Package, Vercel Web, Vitest, VS Code, and Worker.

Elysia supports TanStack Router and Next.js clients. With Better Auth, Elysia supports email and password without plugins.

## 📚 Documentation

The documentation site is not live yet. Until it is, this README covers usage, and [GitHub Discussions](https://github.com/ryuudotgg/forge/discussions) is the place for questions.

## 🤝 Contributing

We welcome and highly appreciate contributions! However, before you jump right into it, we
would like you to review our [Contributing Guidelines](https://github.com/ryuudotgg/forge/blob/main/CONTRIBUTING.md) to make sure you
have a smooth experience.

### Good First Issues

We have a list of [good first issues](https://github.com/ryuudotgg/forge/issues?q=is:open+is:issue+label:%22good+first+issue%22) that have a relatively limited scope. This is a great place for newcomers to start, gain experience, and get familiar with our contribution process.

## 🛡️ Code of Conduct

We have a [Code of Conduct](https://github.com/ryuudotgg/forge/blob/main/CODE_OF_CONDUCT.md) in place to ensure a welcoming and inclusive environment for all contributors. You are **highly encouraged** to read and adhere to it.

## 🔧 Support

- 🌟 Star this repo to show support
- 🎯 Report issues on [GitHub](https://github.com/ryuudotgg/forge/issues)
- 💬 Ask questions in [GitHub Discussions](https://github.com/ryuudotgg/forge/discussions)
- 🔊 Join our community on [Discord](https://discord.gg/YaarU42KxQ)

## 📝 Versioning

Forge follows [SemVer](https://semver.org). Each release is tagged `vx.y.z` and listed with its changelog on the [releases page](https://github.com/ryuudotgg/forge/releases).

## 👥 Authors

- Ryuu ([@ryuudotgg](https://github.com/ryuudotgg))

## 🔒 Security

If you believe you have found a security vulnerability, please report it as described in our [Security Policy](https://github.com/ryuudotgg/forge/blob/main/SECURITY.md).

## 📄 License

This project is licensed under the MIT License. See [LICENSE.md](https://github.com/ryuudotgg/forge/blob/main/LICENSE.md) for details.
