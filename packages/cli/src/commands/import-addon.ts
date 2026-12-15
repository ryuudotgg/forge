import { log } from "@clack/prompts";
import { type AddonDetails, type AddonRequest, Apply } from "@ryuugg/core";
import { fail, recordChanges, succeed } from "../outcome";
import { confirm } from "../prompt";
import { activeRun, asks, runMode } from "../run";
import { runCliEffectValue } from "../runtime";
import type { ParsedValues } from "./registry";

export function importArguments(values: ParsedValues) {
	return [
		...(typeof values.from === "string" ? ["--from", values.from] : []),
		...(typeof values.sha256 === "string" ? ["--sha256", values.sha256] : []),
		...(values.replace === true ? ["--replace"] : []),
	];
}

export function addonSummary(addon: AddonDetails) {
	return [
		`${addon.name} ${addon.version} (local)`,
		`SHA-256 ${addon.sha256}`,
		...addon.outputs,
	].join("\n");
}

export function importedEntry(addon: AddonDetails) {
	const summary = `Local addon ${addon.version}`;
	return {
		id: addon.name,
		kind: "addon",
		source: "local",
		category: "tooling",
		targetMode: "single",
		summary,
		description: summary,
		keywords: [],
		experimental: false,
		available: true,
		capabilities: [],
		frameworks: [],
		requiredSlots: [],
		...addon,
	};
}

export async function runAddon(request: AddonRequest, values: ParsedValues) {
	const plan = await runCliEffectValue(Apply.planAddon(".", request));
	const { details, changes } = plan;
	activeRun().report.addon = details;
	const summary = addonSummary(details);
	log.info(summary);

	if (changes.removed.length)
		log.info(["Files to remove", ...changes.removed].join("\n"));

	const command =
		request.action === "add"
			? ["add", ...importArguments({ ...values, sha256: details.sha256 })]
			: ["remove", request.name];

	if (values.sha256 !== undefined && values.sha256 !== details.sha256)
		fail(
			"The SHA-256 doesn't match this descriptor. Preview it again with --dry-run.",
		);

	if (runMode() === "preview") {
		recordChanges(changes);
		succeed("Nothing was written.");
		return;
	}

	if (request.action === "add" && values.sha256 === undefined) {
		if (!asks() || values.yes === true)
			fail(
				"Preview the addon with --dry-run and pass its SHA-256 with --sha256 to confirm.",
			);

		if (
			!(await confirm({
				message: `Import ${details.name} with this SHA-256?`,
				initialValue: false,
			}))
		)
			fail("Forge didn't import the addon.");
	}

	await runCliEffectValue(plan.apply(command));
	recordChanges(changes);
	succeed(
		`Forge ${request.action === "add" ? "imported" : "removed"} ${details.name}.`,
	);
}
