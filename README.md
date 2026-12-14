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
  <a href="https://github.com/ryuudotgg/forge/releases">Releases</a>
  ·
  <a href="https://github.com/ryuudotgg/forge/issues">Issues</a>
</p>

<p align="center">
  <a href="LICENSE.md">
    <img src="https://img.shields.io/github/license/ryuudotgg/forge?style=for-the-badge&labelColor=000000" alt="MIT License">
  </a>
  <a href="https://discord.gg/YaarU42KxQ">
    <img src="https://img.shields.io/discord/1131068064637649048?style=for-the-badge&labelColor=000000&color=5865F2&label=Discord" alt="Discord Community">
  </a>
</p>

Forge creates a TypeScript monorepo from the frameworks and tools you choose. You can add another app, remove an addon or update generated files as the project changes.

## Getting started

### Install

Until the first npm release, build Forge from source. Use Git, the Node.js version in [.nvmrc](.nvmrc) and the pnpm version in [package.json](package.json).

```bash
git clone https://github.com/ryuudotgg/forge.git
cd forge
pnpm install
pnpm build --filter=@ryuugg/forge
node packages/cli/dist/index.mjs --help
```

From the directory where you want to create a project, run `node /path/to/forge/packages/cli/dist/index.mjs`. The examples below use `forge` for that command. Running it without arguments starts the project wizard.

After the first release, you can run `pnpm dlx @ryuugg/forge`, `npx @ryuugg/forge` or `bunx @ryuugg/forge` without building from source.

### Secondary web apps

Repeat `--web` to create multiple apps. A framework on its own selects the primary app in `apps/web`. Change its name with `--web-name` or `webName`. Use `name=framework` for each additional app in `apps/<name>` and append `+client` to connect it to your API.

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

| Command | What it does |
| --- | --- |
| `forge` (`create`) | Forge a new project from a framework, template, and addons. |
| `forge add [addon-id]` | Add an addon to your project. |
| `forge remove [addon-id]` | Remove an addon from your project. |
| `forge update` | Reconcile your installed addons and templates. |
| `forge list [query]` | Browse the Forge catalog. |
| `forge info <id>` | Show details for a catalog entry. |
| `forge schema` | Print the create config as a JSON Schema. |

### Non-interactive

Pass a JSON config file to skip the prompts.

```bash
forge --config forge.json
```

Only `name` is required.

```json
{ "name": "Acme" }
```

Omitted keys use the wizard defaults, just like `--yes`. Use `none` or an empty list to skip an option.

```json
{ "name": "Acme", "database": "none", "addons": [] }
```

Run `forge schema > forge.schema.json` and add `"$schema": "./forge.schema.json"` to your config for editor validation.

You can also use flags. For example, `forge --name acme --web nextjs --yes` uses the defaults for all other options. Without a terminal, use `--yes` or `--config` to fill in missing answers. If Forge still needs an answer, it exits with code 1 and names the flag to pass.

Use `--no-install` to skip dependency installation and `--no-git` to skip Git initialization. If either step fails, Forge keeps the project, prints a warning and exits with code 1.

Forge rejects unknown keys. Choices accept an ID or display name. The table lists the IDs.

| Key | Value |
| --- | --- |
| `name` | Project name, any text up to 214 characters. |
| `slug` | Package scope for the project, a valid unscoped npm package name. Made from the name when you leave it out. |
| `path` | Directory for the project, relative and inside the working directory. ./ and the slug when you leave it out. |
| `runtime` | JavaScript runtime. Takes `Node.js`. |
| `packageManager` | Package manager. Takes `pnpm`, `npm`, `Yarn`, or `Bun`. |
| `catalogs` | How pnpm Catalogs share dependency versions. Scoped keeps one catalog per group, and none writes versions inline. Requires pnpm. Takes `flat`, `scoped`, or `none`. |
| `linter` | Linter and formatter. Takes `biome`, `oxc`, or `none`. |
| `platforms` | Platforms to support. Must include the platform of every framework you set. A list of `web` or `mobile`. |
| `web` | Primary web framework. Takes `nextjs`, `react-router`, `tanstack-router`, or `tanstack-start`. |
| `webName` | Primary web app name. |
| `webApps` | Secondary web apps, each an object with a name no other web app uses, a framework, and an optional client boolean and port number. An empty list leaves it out. |
| `desktop` | Desktop framework, for when the desktop platform arrives. Takes `electron` or `tauri`. |
| `mobile` | Mobile framework. Takes `expo`. |
| `backend` | Backend framework, or the same app as the web framework. Takes `self`, `hono`, `fastify`, `express`, or `none`. |
| `rpc` | RPC provider. Takes `trpc`, `orpc`, or `none`. |
| `database` | Database. Takes `mysql`, `postgresql`, `sqlite`, or `none`. |
| `orm` | ORM. Takes `drizzle`, `prisma`, or `none`. |
| `databaseProvider` | Hosting provider for the database. Takes `planetscale`, `neon`, `nile`, `supabase`, `prisma-postgres`, `turso`, or `none`. |
| `authentication` | Authentication provider. Takes `better-auth` or `none`. |
| `authMethods` | Sign in methods. Requires Better Auth. A list of `email-password`, `google`, `apple`, `passkey`, `email-otp`, or `magic-link`. |
| `authPlugins` | Better Auth plugins. Requires Better Auth. A list of `two-factor`, `username`, `admin`, `organization`, or `polar`. An empty list leaves it out. |
| `style` | Web styling framework. Takes `tailwind` or `none`. |
| `nativeStyleFramework` | Mobile styling framework. Takes `nativewind` or `none`. |
| `uiLibrary` | Primitive library for the shared UI components. Takes `base-ui` or `radix`. |
| `addons` | Optional addons. A list of `commitlint`, `github-ci`, `lefthook`, `shared`, `vitest`, `vscode`, or `worker`. An empty list leaves it out. |
| `emailProvider` | Email provider. Takes `resend`, `postmark`, `smtp`, or `none`. |
| `installDeps` | Whether to install dependencies. |
| `gitInit` | Whether to initialize Git, or the message for its first commit. |

### Flags

Run `forge --help` for flags by command. Flags that set config keys accept the same values as the keys above.

| Flag | Commands | What it does |
| --- | --- | --- |
| `-h`, `--help` | Every command | Prints the help, which lists each command's flags. |
| `-v`, `--version` | Every command | Prints the version of Forge. |
| `--kind` | `list` | Lists only one kind of entry: `addon`, `framework`, or `template`. |
| `-c`, `--config` | `create` | Reads the answers from a JSON config file. |
| `--name` | `create` and `add` | Sets `name`. With `forge add <framework>`, it names the new web app. |
| `--path` | `create` | Sets `path`. |
| `--runtime` | `create` | Sets `runtime`. |
| `--package-manager` | `create` | Sets `packageManager`. |
| `--catalogs` | `create` | Sets `catalogs`. |
| `--linter` | `create` | Sets `linter`. |
| `--web` | `create` | Sets `web` and `webApps`. Repeat it per app, as shown under Secondary web apps. |
| `--web-name` | `create` | Sets `webName`. |
| `--desktop` | `create` | Sets `desktop`, for when the desktop platform arrives. |
| `--mobile` | `create` | Sets `mobile`. |
| `--backend` | `create` | Sets `backend`. |
| `--rpc` | `create` | Sets `rpc`. |
| `--database` | `create` | Sets `database`. |
| `--orm` | `create` | Sets `orm`. |
| `--database-provider` | `create` | Sets `databaseProvider`. |
| `--auth` | `create` | Sets `authentication`. |
| `--style` | `create` | Sets `style`. |
| `--native-style` | `create` | Sets `nativeStyleFramework`. |
| `--email` | `create` | Sets `emailProvider`. |
| `--no-install` | `create` and `add` | Sets `installDeps` to false. With `forge add`, it skips the install and reformat when the addon replaces your linter. |
| `--no-git` | `create` | Sets `gitInit` to false. |
| `--client` | `add` | Marks the web app that `forge add <framework>` creates as an API client. |
| `--keep-user` | `add`, `remove`, and `update` | Keeps your value in each conflicted cell while applying Forge's other changes. |
| `--accept-forge` | `add`, `remove`, and `update` | Takes Forge's value in each conflicted cell and overwrites conflicting files. When the command removes files, it removes them even if you edited them. |
| `--dry-run` | `add`, `remove`, and `update` | Prints the files the command would write, remove, and move without writing anything, or the conflict that would stop it. A linter switch can't be previewed, since it also installs dependencies and reformats your files. |
| `--check` | `update` | Exits 2 when an update is waiting and 0 when the project is up to date, without writing anything. |
| `--yes` | `create`, `add`, and `remove` | Answers for you where it can. `create` takes the default for every value you don't pass and never prompts. `add` never asks for a web app name and stops when `--name` is missing. `remove` takes the web app over an addon of the same name and stops when several web apps match. |
| `--json` | `create`, `add`, `remove`, `update`, `list`, and `info` | Prints one JSON document on stdout and never prompts. `list` and `info` print it only when they succeed. |

### Exit codes and JSON output

Forge exits with code 0 on success and 1 on error. It exits with code 2 if a conflict or an edited file blocks a change, or if `forge update --check` finds a pending update.

With `--json`, Forge writes one JSON document to stdout. The versioned formats allow new fields.

- `create`, `add`, `remove` and `update` return `forgeResultVersion: 1`, `command`, `status` (`done`, `preview`, `refused` or `error`), `written`, `removed`, `moved`, `conflicts`, `refusals`, `next` and `message`.
- On success, `list` and `info` return `forgeListVersion: 1` with `entries` or a single `entry`, respectively.

## Keeping a project current

Commit your changes before running `forge update` so you can review the diff. Keep `.forge/` and each `forge.json` in Git. Forge uses them to tell your edits apart from changes to its templates.

The last three columns show exit codes in CI, with `--json` or without a terminal.

| Command | What it does | Up to date | Changes waiting | Conflicting value |
| --- | --- | --- | --- | --- |
| `forge update --check` | Reports whether an update is waiting, without writing anything. | 0 | 2 | 2 |
| `forge update --dry-run` | Previews the files the update would write, remove, and move without writing anything, or names the conflict that would stop it. | 0 | 0 | 2 |
| `forge update` | Applies the update, or stops on a conflict, names it, and writes nothing. | 0 | 0 | 2 |
| `forge update --keep-user` | Applies the update and keeps your value in each conflict. | 0 | 0 | 0 |
| `forge update --accept-forge` | Applies the update and takes Forge's value in each conflict. | 0 | 0 | 0 |

A value conflicts when you and Forge change it differently, for example by picking different versions of a dependency. In a terminal, Forge asks which value to keep. It still stops if it would overwrite an unrelated file. `--check` can also report a pending update when only Forge's record of who owns a file will change.

- **Managed files** include `package.json` and project configs. Forge merges its changes with yours. If it can't merge an edited file, it keeps your copy and saves a diff under `.forge/declined`.
- **Starter files** include the home page, UI components and project README. Forge stops updating a starter once you edit it. Delete it to restore the generated version. For grouped starters such as sign-in screens or email layouts, editing one file stops updates to the whole group. Delete all members to restore the group.
- **Write-once files** include `routeTree.gen.ts` and the email package's `src/custom.ts`. Forge creates them once. It also creates `.env` if missing and never tracks its contents.

## Features

Every project uses strict TypeScript and Turborepo. Run `forge list` to browse the catalog, including upcoming options marked Coming Soon.

- **Package managers**: pnpm, npm, Yarn, and Bun.
- **Runtimes**: Node.js.
- **Web frameworks**: Next.js, React Router, TanStack Router, and TanStack Start.
- **Mobile frameworks**: Expo.
- **Backends**: Hono, Fastify, and Express.
- **RPC**: tRPC and oRPC.
- **Databases**: MySQL, PostgreSQL, and SQLite.
- **ORMs**: Drizzle ORM and Prisma.
- **Database providers**: PlanetScale, Neon, Nile, Supabase, Prisma Postgres, and Turso.
- **Authentication**: Better Auth.
- **Sign in methods**: Email and password, Google, Apple, Passkey, Email OTP, and Magic link.
- **Auth plugins**: Two-factor, Username, Admin, Organization, and Polar.
- **Email providers**: Resend, Postmark, and SMTP.
- **Styling**: Tailwind CSS and NativeWind.
- **UI primitives**: Base UI and Radix UI.
- **Linters**: Biome and Oxc.
- **Addons**: commitlint, GitHub CI, Lefthook, Shared Package, Vitest, VS Code, and Worker.

## Help and contributions

Ask questions in [Discussions](https://github.com/ryuudotgg/forge/discussions) or on [Discord](https://discord.gg/YaarU42KxQ). [Report bugs](https://github.com/ryuudotgg/forge/issues) on GitHub and [report security issues privately](SECURITY.md).

See the [contributing guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md).

[MIT license](LICENSE.md) · [Ryuu](https://github.com/ryuudotgg)
