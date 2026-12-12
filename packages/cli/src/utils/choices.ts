import type { ChoiceTable } from "@ryuugg/generators";
import { listAnd } from "./list";

export type Choices<Id extends string> = ChoiceTable<Id>;

export function unsupportedMessage<Id extends string>(
	choices: Choices<Id>,
	ids: ReadonlyArray<Id>,
) {
	return `We don't support ${listAnd.format(ids.map((id) => choices.label(id)))} yet.`;
}

export function choiceOptions<Id extends string>(choices: Choices<Id>) {
	return choices.ids.map((id) => ({
		label: choices.label(id),
		value: id,
		...(choices.available(id) ? {} : { hint: "coming soon" }),
	}));
}
