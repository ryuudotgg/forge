import { examples, type Page, shell } from "./pages.ts";
import type { Reference } from "./reference.ts";

export interface Preset {
	name: string;
	packageManager: string;
	backend: string;
	database: string;
	authentication: string;
	emailProvider: string;
	addons: string[];
	web?: string;
	webApps?: { name: string; framework: string; client: boolean }[];
	mobile?: string;
	nativeStyleFramework?: string;
}

const common = {
	packageManager: "pnpm",
	database: "none",
	authentication: "none",
	emailProvider: "none",
	addons: [],
};

export const recipes = [
	{
		title: "Self-Hosted Next.js",
		intro: "Serve the site and its tRPC API from one Next.js app on port 3000.",
		config: { name: "studio", web: "nextjs", backend: "self", ...common },
		layout: ["apps/web/app/api/trpc/", "packages/trpc/", "packages/ui/"],
		start:
			'Open http://localhost:3000. Stop the server with Ctrl+C before you <a href="#vitest">add Vitest</a>.',
	},
	{
		title: "TanStack Router With Hono",
		intro:
			"Run TanStack Router on port 3000 and a second client, a Next.js admin app, on port 3002. Both call Hono on port 3001.",
		config: {
			name: "portal",
			web: "tanstack-router",
			webApps: [{ name: "admin", framework: "nextjs", client: true }],
			backend: "hono",
			...common,
		},
		layout: [
			"apps/web/",
			"apps/admin/",
			"apps/server/",
			"packages/trpc/",
			"packages/ui/",
		],
		start:
			'Open http://localhost:3000 and http://localhost:3002. If you change a port, check the origins in <code>.env</code>. See how to <a href="#conflict">resolve a Vite conflict</a> on an older project.',
	},
	{
		title: "Expo With NativeWind and Hono",
		intro:
			"Style an Expo app with NativeWind and call the Hono API on port 3001. Have an iOS simulator, Android emulator or phone ready.",
		config: {
			name: "pocket",
			mobile: "expo",
			nativeStyleFramework: "nativewind",
			backend: "hono",
			...common,
		},
		layout: ["apps/mobile/", "apps/server/", "packages/trpc/"],
		start:
			'Open the app from the Expo terminal. To change the API address, edit <code>EXPO_PUBLIC_SERVER_URL</code> in <code>.env</code> and restart Expo. Use <code>10.0.2.2</code> for the Android emulator or your computer\'s LAN address for a phone on the same network. Keep port 3001. See <a href="#state">which files to commit</a>.',
	},
] satisfies {
	title: string;
	intro: string;
	config: Preset;
	layout: string[];
	start: string;
}[];

export function recipePage(ref: Reference): Page {
	const { run, check } = examples(ref);
	const shared = [
		"README.md",
		"apps/web/package.json",
		"package.json",
		"pnpm-workspace.yaml",
		"turbo.json",
	];

	const tests = ["apps/web/src/forge.test.ts", "apps/web/vitest.config.ts"];

	function step(args: string, written: string[] = [], removed: string[] = []) {
		return `${shell(`${run} ${args} --json`)}<pre tabindex="0"><code>${JSON.stringify({ written, removed }, null, 2)}</code></pre>`;
	}

	const links = recipes.map(
		({ title, config }) => `<li><a href="#${config.name}">${title}</a></li>`,
	);

	return {
		path: "/recipes/",
		title: "Recipes",
		intro:
			"Choose a project, run it locally, then try an update. These examples use pnpm and need no database or external accounts.",
		sections: [
			{
				id: "start",
				title: "Choose a Project",
				body: `<ul class="choices">${links.join("")}</ul>
				<h3>Prerequisites</h3>
				<p>Use Node.js 22 or later and pnpm 10 or later to run Forge. On Windows, use WSL. Start each recipe in an empty directory. After creation, use the Node.js version in <code>.nvmrc</code> and the pnpm version in <code>package.json</code>.</p>
				<p>Already have a project? <a href="#vitest">Try a local update</a>, <a href="#upgrade">upgrade CI</a> or <a href="#updates">schedule updates</a>.</p>`,
			},
			...recipes.map(({ title, config, intro, layout, start }) => ({
				id: config.name,
				title,
				body: `<p>${intro}</p>
				<a class="next" href="/builder/?recipe=${config.name}">Customize in Stack Builder</a>
				<h3>Create the Project</h3>
				<p>Check the <a href="#start">prerequisites</a>. Save this as <code>forge.json</code> outside the new <code>${config.name}/</code> directory.</p>
				${shell(JSON.stringify(config, null, 2), "forge.json")}
				${shell(`${run} create --config forge.json --no-install --no-git --json`)}
				<h3>Project Layout</h3>
				<pre tabindex="0"><code>${layout.map((path) => `${config.name}/${path}`).join("\n")}</code></pre>
				<h3>Start Development</h3>
				${shell(`cd ${config.name}\npnpm install\npnpm dev`)}
				<p>${start}</p>`,
			})),
			{
				id: "vitest",
				title: "Add Vitest to Next.js",
				body: `<p>Run these commands from <code>studio/</code>. The lists below show the JSON output for project files. Forge also updates its records under <code>.forge/</code>.</p>
				${step("add vitest", [...shared, ...tests].sort())}
				<p>Run <code>pnpm install</code> to refresh the lockfile. Run <code>pnpm test</code> to try the generated test.</p>`,
			},
			{
				id: "starter",
				title: "Keep Your Home Page",
				body: `<p>In <code>apps/web/app/page.tsx</code>, change the heading from <code>studio</code> to <code>Studio Calendar</code>. Preview an update.</p>
				${step("update --dry-run")}
				<p>The preview leaves your files untouched. Both lists are empty because Forge can give up ownership of an edited starter without rewriting it. Apply the update to record that decision.</p>
				${step("update")}
				<p>Open the home page again. Your heading stays in place and you now maintain the file.</p>`,
			},
			{
				id: "remove",
				title: "Remove Vitest",
				body: `<p>Leave the generated test and its config unchanged for this example.</p>
				${step("remove vitest", shared, tests)}
				<p>Run <code>pnpm install</code> again, then check for pending updates.</p>
				${shell(check)}
				<p>Forge reports that the project is up to date and exits with code 0.</p>`,
			},
			{
				id: "conflict",
				title: "Resolve a Vite Conflict",
				body: `<p><a href="/recipes/portal-vite.tar.gz" download>Download the Vite practice project</a>. Unpack it in an empty directory and open <code>portal/</code>. This copy simulates an older Forge baseline. You can try the conflict without installing dependencies.</p>
				<p>In <code>pnpm-workspace.yaml</code>, change <code>vite: 7.1.0</code> to <code>vite: 7.0.0</code>. The current template raises the same key.</p>
				${shell(`${run} update --json`)}
				<p>Forge exits with code 2 before writing anything. This redacted excerpt omits the target version.</p>
				<pre tabindex="0"><code>{
  "status": "refused",
  "conflicts": [{
    "path": "pnpm-workspace.yaml",
    "key": "catalog.vite",
    "base": "7.1.0",
    "user": "7.0.0"
  }]
}</code></pre>
				<p>Read every conflict first. Use this command only if you want your version for all of them.</p>
				${shell(`${run} update --keep-user`)}
				<p>Vite remains at <code>7.0.0</code>. Review <code>.forge/declined/pnpm-workspace.yaml.diff</code> for the skipped changes. For a mixed result, edit the conflicting keys individually and preview again.</p>`,
			},
			{
				id: "upgrade",
				title: "Upgrade an Older CI Workflow",
				body: `<p><a href="/recipes/studio-0.1.1.tar.gz" download>Download the CI example</a>. Unpack it in an empty directory and open <code>studio/</code>. This project was created by <code>@ryuugg/forge@0.1.1</code> with <code>github-ci</code> and <code>vitest</code> enabled. Its <code>.github/workflows/ci.yml</code> checks types but skips the test suite.</p>
				<p>In <code>pnpm-workspace.yaml</code>, give <code>@biomejs/biome</code> a test version one minor higher than in the original <code>studio/</code> project. Add <code>"hello": "echo hello"</code> to the root scripts. Preview the changes before you apply them.</p>
				${shell(`${run} update --dry-run --json`)}
				<p>Look for <code>.github/workflows/ci.yml</code> under <code>written</code>. Review the other paths before continuing.</p>
				${shell(`${run} update --json`)}
				<p>CI now runs <code>pnpm run test</code> when the root package defines a test script. Forge keeps your newer Biome version and your <code>hello</code> script. The test version may be unpublished. Restore the Biome version from the original <code>studio/</code> project before installing. Run <code>pnpm install</code> and commit <code>pnpm-lock.yaml</code> so CI can run <code>pnpm install --frozen-lockfile</code>.</p>`,
			},
			{
				id: "updates",
				title: "Open Weekly Update Pull Requests",
				body: `<p>Return to the original <code>studio/</code> project. You can enable <code>github-updates</code> without <code>github-ci</code>.</p>
				${shell(`${run} add github-updates --json`)}
				<p>Commit <code>.github/workflows/forge-update.yml</code> with the project and its <code>pnpm-lock.yaml</code>. Enable Actions and Issues on GitHub. In <strong>Settings &gt; Actions &gt; General</strong>, allow GitHub Actions to create and approve pull requests. Allow writes to <code>forge/updates</code>, issues and pull requests.</p>
				<p>Every Monday, <strong>Forge update</strong> checks the default branch with the latest stable CLI. Before opening a pull request, it verifies a frozen install in a clean checkout. For pnpm, it runs <code>pnpm install --frozen-lockfile --ignore-scripts</code>.</p>
				<h3>Recover From a Refused Update</h3>
				<p>Open the <strong>Forge update needs attention</strong> issue. Workflow changes require a local update. For conflicts, review the listed paths and keys. Run the check and preview locally. Check the current stable version with <code>pnpm view @ryuugg/forge@latest version</code>. If it differs from this page, use that exact version in all three commands. The check and preview exit with code 2 on a conflict.</p>
				${shell(check)}
				${shell(`${run} update --dry-run`)}
				<p>Resolve each conflict, then run the update. See <a href="#conflict">Resolve a Vite Conflict</a> before using a resolution flag.</p>
				${shell(`${run} update`)}
				<p>If dependencies changed, run <code>pnpm install</code>. Review and commit the changes, including the lockfile. Once they reach the default branch, rerun <strong>Forge update</strong> there. A clean run closes the issue.</p>`,
			},
			{
				id: "state",
				title: "Decide What to Commit",
				body: `<p>The Hono projects use <code>.env</code> for local values. Keep it out of Git. Commit <code>.env.example</code> with safe defaults so teammates know which keys to set. Expo bundles public values into the app. Never put secrets there. A redacted local setting looks like this.</p>
				<pre tabindex="0"><code>EXPO_PUBLIC_SERVER_URL="http://[redacted]:3001"</code></pre>
				<p>Commit <code>.forge/manifest.json</code>, <code>.forge/lock.json</code>, <code>.forge/bases/</code> and each module's <code>forge.json</code>. Forge compares these records with your files during an update. The input file outside your project is separate.</p>`,
			},
		],
	};
}
