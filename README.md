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

> **Note**: This project is still a work in progress. 🚧

## What is Ryuu's Forge?

Ryuu's Forge is a powerful CLI tool designed to kickstart your new project in just a few minutes. It gives you complete control over your project's architecture, allowing you to set up all necessary components quickly, and the right way.

## 🚀 Getting Started

Run Forge with your package manager of choice, no install required:

```bash
pnpm dlx @ryuugg/forge
# or
npx @ryuugg/forge
# or
bunx @ryuugg/forge
```

`create` is the default command, so a bare invocation launches the interactive wizard and walks you through your framework, addons, and tooling.

### Secondary web apps

The wizard can add web apps with separate names and frameworks. For flags, repeat
`--web`: a bare framework selects the primary app, which defaults to `apps/web`.
Use `--web-name` or `webName` in a config file to change its name. `name=framework`
adds an app at `apps/<name>`, and `name=framework+client` adds one that calls
your API.

```bash
pnpm dlx @ryuugg/forge --web tanstack-router --web admin=nextjs+client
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

Skip the prompts by pointing Forge at a JSON config file:

```bash
pnpm dlx @ryuugg/forge --config forge.json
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

Pass `--no-install` to skip dependency installation and `--no-git` to skip Git initialization.

Flags work too. `forge --name acme --web nextjs --yes` takes the wizard's default for every value you don't pass, and a choice flag takes `none` where the key does. Without a terminal and without `--yes`, Forge never prompts: it exits 1 with a sentence naming the flag to pass. A failed install or Git step keeps the project, prints a warning, and exits 1.

Config files accept these top level keys. Unknown keys are rejected. Choice values take an ID or display name, and `forge schema` lists the IDs.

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

`forge add`, `forge remove`, and `forge update` take these flags:

| Flag | What it does |
| --- | --- |
| `--keep-user` | Keep your value in each conflicted cell while applying Forge's non-conflicting changes. |
| `--accept-forge` | Take Forge's value in each conflicted cell and overwrite conflicting files. |
| `--dry-run` | Print the files the command would write, remove, and move, and any conflict, without writing anything. |
| `--json` | Print one JSON result on stdout and never prompt, also accepted by `forge create`. |
| `--check` | `forge update` only. Exit 2 when an update would change your files and 0 when the project is up to date, without writing anything. |

Each command accepts only its own flags, and `forge --help` lists them per command. Forge exits 0 when it's done, 2 when it stops on a conflict or an edited file and names the flag or edit that resolves it, and 1 for anything else. The `--json` result holds `forgeResultVersion: 1`, `command`, `status` (`done`, `preview`, `refused` or `error`), the `written`, `removed` and `moved` paths, `conflicts`, `refusals`, `next` and `message`; fields are only ever added. A linter switch can't be previewed, since it also installs dependencies and reformats your files.

Without a flag, `forge update` keeps your version of any file you edited that Forge can't merge with its new version, and saves Forge's change as a diff under `.forge/declined`. Conflicting values in a file it can merge still stop the update until you pick a side.

## ✨ Key Features

- 🧩 **Composable addons** - Mix and match frameworks, ORMs, auth, and tooling instead of settling for one fixed template.
- 🔄 **Lifecycle management** - Add, remove, and update addons in an existing project with `add`, `remove`, and `update`.
- 📦 **Your package manager** - Scaffold with pnpm, npm, Yarn, or Bun.
- 🏗️ **Typed end to end** - Strict TypeScript across the whole monorepo.
- ▲ **Next.js, React Router, TanStack Router, and TanStack Start** - Modern React apps wired up and ready to go.
- 🔥 **Hono backend** - Run tRPC and Better Auth in a standalone Node.js API app.
- 🗄️ **Database your way** - Drizzle or Prisma over PostgreSQL, MySQL, or SQLite, with providers like PlanetScale, Neon, Supabase, and Turso.
- 🔌 **tRPC** - End-to-end typesafe APIs.
- 🔐 **Better Auth** - Authentication ready out of the box.
- 🎨 **Tailwind CSS** - Styling paired with Base UI or Radix components.
- 🛠️ **Batteries included** - Biome, Turborepo, Vitest, and optional GitHub CI, Lefthook, and commitlint.

## 📚 Documentation

The documentation site is not live yet. Until it is, this README covers usage, and [GitHub Discussions](https://github.com/ryuudotgg/forge/discussions) is the place for questions.

## 🤝 Contributing

We welcome and highly appreciate contributions! However, before you jump right into it, we
would like you to review our [Contributing Guidelines](CONTRIBUTING.md) to make sure you
have a smooth experience.

### Good First Issues

We have a list of [good first issues](https://github.com/ryuudotgg/forge/issues?q=is:open+is:issue+label:%22good+first+issue%22) that have a relatively limited scope. This is a great place for newcomers to start, gain experience, and get familiar with our contribution process.

## 🛡️ Code of Conduct

We have a [Code of Conduct](CODE_OF_CONDUCT.md) in place to ensure a welcoming and inclusive environment for all contributors. You are **highly encouraged** to read and adhere to it.

## 🔧 Support

- 🌟 Star this repo to show support
- 🎯 Report issues on [GitHub](https://github.com/ryuudotgg/forge/issues)
- 💬 Ask questions in [GitHub Discussions](https://github.com/ryuudotgg/forge/discussions)
- 🔊 Join our community on [Discord](https://discord.gg/YaarU42KxQ)

## 📝 Versioning

Forge follows [SemVer](https://semver.org). The CLI and its packages share one version number, and each release will be tagged `vx.y.z`. Once releases are published, every version and its changelog will be listed on the [releases page](https://github.com/ryuudotgg/forge/releases).

## 👥 Authors

- Ryuu ([@ryuudotgg](https://github.com/ryuudotgg))

## 🔒 Security

If you believe you have found a security vulnerability, please report it as described in our [Security Policy](SECURITY.md).

## 📄 License

This project is licensed under the MIT License - see [LICENSE.md](LICENSE.md) for details.
