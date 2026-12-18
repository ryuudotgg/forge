import { type InspectedFile, inspectProject } from "@ryuugg/core";
import { runCliEffectValue } from "../runtime";
import { listAnd } from "../utils/list";

const policies = {
	managed:
		"Forge tracks this file. Preview updates with forge update --dry-run.",
	shared: "Forge combines contributions to this file.",
	starter: "Forge preserves your edits to this starter.",
	user: "Forge leaves this file to you.",
	unmanaged: "Forge has no ownership record for this file.",
};

function describeFiles(files: readonly InspectedFile[]) {
	if (!files.length) return "Forge tracks no files in this project.";

	const lines = files.map(
		({ path, policy, status, contributors, targets, detached }) => {
			const owners = listAnd.format(contributors) || "none recorded";
			const destinations = listAnd.format(targets) || "none recorded";
			return `${path} (${policy}, ${status}${detached ? ", detached" : ""})\n  Contributors: ${owners}\n  Targets: ${destinations}`;
		},
	);

	const used = new Set(files.map((file) => file.policy));
	const legend = [...used].map((policy) => `${policy}: ${policies[policy]}`);
	return `${lines.join("\n")}\n\n${legend.join("\n")}`;
}

export async function runInspect(positionals: string[], json: boolean) {
	if (positionals.length > 1)
		throw new Error(
			"Pass one file path or omit it to inspect all tracked files.",
		);

	const files = await runCliEffectValue(inspectProject(".", positionals[0]));
	console.log(
		json
			? JSON.stringify({ forgeInspectVersion: 1, files }, null, "\t")
			: describeFiles(files),
	);
}
