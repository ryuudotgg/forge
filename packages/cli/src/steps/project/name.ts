import { packageNameIssue, projectNameIssue } from "@ryuugg/generators";
import { fail } from "../../outcome";
import { text } from "../../prompt";
import { asks } from "../../run";
import { slugify } from "../../utils/slugify";
import { defineStep } from "../types";

function nameIssue(
	name: string,
	givenSlug: string | undefined,
): string | undefined {
	const issue = projectNameIssue(name.trim());
	if (issue !== undefined || givenSlug !== undefined) return issue;

	const slug = slugify(name);
	if (slug === "")
		return `We couldn't make a package name from ${JSON.stringify(name.trim())}. Try a name with letters or numbers.`;

	return packageNameIssue(slug);
}

const nameStep = defineStep<{ name: string; slug: string }>({
	id: "name",
	group: "project",
	configKey: null,
	answers: ["name", "slug"],

	shouldRun: () => true,

	async execute(config) {
		const given = config.name;
		if (given !== undefined) {
			const slug = config.slug ?? slugify(given);
			if (packageNameIssue(slug) === undefined) return { name: given, slug };

			if (!asks())
				fail(
					`We couldn't make a package name from ${JSON.stringify(given)}, so set "slug" in a --config file.`,
				);
		}

		const name = await text({
			message: "What is the name of your project?",
			placeholder: "eg. Acme",
			validate: (value) => nameIssue(value ?? "", config.slug),
		});

		const trimmed = name.trim();
		return { name: trimmed, slug: config.slug ?? slugify(trimmed) };
	},
});

export default nameStep;
