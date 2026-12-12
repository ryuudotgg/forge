export const listAnd = new Intl.ListFormat("en", {
	style: "long",
	type: "conjunction",
});

export function conflictMessage(
	path: string,
	earlier: ReadonlyArray<string>,
	definitionId: string,
) {
	return earlier.length === 1 && earlier[0] === definitionId
		? `${path} is written twice by ${definitionId}, in two different ways.`
		: `${path} is written by ${writtenBy([...earlier, definitionId])}.`;
}

export function writtenBy(definitionIds: ReadonlyArray<string>) {
	const unique = [...new Set(definitionIds)];
	return unique.length === 2
		? `both ${listAnd.format(unique)}`
		: listAnd.format(unique);
}
