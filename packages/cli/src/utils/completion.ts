import { type PackageManager, packageManagerCommand } from "@ryuugg/core";

export function shellArgument(value: string) {
	if (/^[\w@+=:,./-]+$/.test(value)) return value;
	if (!/["$`\\!%]/.test(value)) return `"${value}"`;
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function completionLine(
	done: string,
	applied: { readonly dependenciesChanged: boolean },
	packageManager: PackageManager,
) {
	return applied.dependenciesChanged
		? `${done} ${installLine(packageManager)}`
		: done;
}

export function completionNext(
	applied: { readonly dependenciesChanged: boolean },
	packageManager: PackageManager,
) {
	return applied.dependenciesChanged
		? `${packageManagerCommand(packageManager)} install`
		: undefined;
}

export function installLine(packageManager: PackageManager) {
	return `Run "${packageManagerCommand(packageManager)} install" to update your dependencies.`;
}
