import type { ApplyOptions, ResolutionPolicy } from "@ryuugg/core";

export type ResolutionArguments = [] | [ApplyOptions];

export function resolutionArguments(
	values: Readonly<Record<string, string | boolean | string[] | undefined>>,
): ResolutionArguments {
	let resolutionPolicy: ResolutionPolicy = "refuse";
	if (values["keep-user"] === true) resolutionPolicy = "keep-user";
	if (values["accept-forge"] === true) resolutionPolicy = "accept-forge";

	return resolutionPolicy === "refuse" ? [] : [{ resolutionPolicy }];
}

export function updateResolutionArguments(
	values: Readonly<Record<string, string | boolean | string[] | undefined>>,
): ApplyOptions {
	const [options] = resolutionArguments(values);
	return options ?? { resolutionPolicy: "keep-user-files" };
}
