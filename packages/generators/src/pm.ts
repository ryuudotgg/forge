import type { PackageManagerId } from "@ryuugg/core";

export function pmRun(
	pm: PackageManagerId,
	script: string,
	args?: string,
): string {
	switch (pm) {
		case "pnpm":
			return args ? `pnpm ${script} ${args}` : `pnpm ${script}`;

		case "npm":
			return args ? `npm run ${script} -- ${args}` : `npm run ${script}`;

		case "yarn":
			return args ? `yarn ${script} ${args}` : `yarn ${script}`;

		case "bun":
			return args ? `bun run ${script} ${args}` : `bun run ${script}`;
	}
}

export interface WorkspacePackageRef {
	readonly name: string;
	readonly path: string;
}

export function pmRunIn(
	pm: PackageManagerId,
	pkg: WorkspacePackageRef,
	script: string,
): string {
	switch (pm) {
		case "pnpm":
			return `pnpm --filter ${pkg.name} run ${script}`;

		case "npm":
			return `npm run ${script} --prefix ${pkg.path}`;

		case "yarn":
			return `yarn workspace ${pkg.name} ${script}`;

		case "bun":
			return `bun --filter ${pkg.name} ${script}`;
	}
}

export function pmDlx(pm: PackageManagerId, command: string): string {
	switch (pm) {
		case "pnpm":
			return `pnpm dlx ${command}`;

		case "npm":
			return `npx ${command}`;

		case "yarn":
			return `yarn dlx ${command}`;

		case "bun":
			return `bunx ${command}`;
	}
}

export function pmExec(pm: PackageManagerId, command: string): string {
	switch (pm) {
		case "pnpm":
			return `pnpm exec ${command}`;

		case "npm":
			return `npx ${command}`;

		case "yarn":
			return `yarn exec ${command}`;

		case "bun":
			return `bunx ${command}`;
	}
}

export function installHook(
	tool: string,
	command: string,
	from?: string,
): string {
	const paths = from === undefined ? "" : `,{paths:['${from}']}`;
	const guard =
		tool === "lefthook" ? "if(require('node:fs').existsSync('.git'))" : "";

	return `node -e "try{require.resolve('${tool}/package.json'${paths});${guard}process.exit(1)}catch{}" || ${command}`;
}
