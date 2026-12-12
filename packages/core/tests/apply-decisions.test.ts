import { Result } from "effect";
import { describe, expect, it } from "vitest";
import type { ResolutionPolicy } from "../src/apply";
import { decideRemoval } from "../src/apply/decide-removal";
import { decideWrite } from "../src/apply/decide-write";
import type { CurrentFile, Decision } from "../src/apply/decision";
import type {
	RemovalObservation,
	RemovalSubject,
	WriteObservation,
} from "../src/apply/observe";
import { makePolicy } from "../src/apply/policy";
import { ForgeError } from "../src/errors";
import type { LockfileArtifact } from "../src/state-format";

const relocate = (path: string) => path;

function file(content: string, hash = `hash:${content}`): CurrentFile {
	return { content, hash, bom: false };
}

function artifact(
	path: string,
	hash: string,
	base?: LockfileArtifact["base"],
): LockfileArtifact {
	return {
		...(base === undefined ? {} : { base }),
		definitionIds: ["fixture"],
		hash,
		kind: base === undefined ? "file" : "surface",
		path,
	};
}

function removal(
	subject: Partial<RemovalSubject>,
	current: CurrentFile,
	base?: string,
): RemovalObservation {
	return {
		subject: {
			planned: "old.txt",
			path: "old.txt",
			attribute: undefined,
			previous: undefined,
			generated: false,
			departing: false,
			inRemovedRoot: false,
			atRemovedRoot: false,
			...subject,
		},
		current: { _tag: "Read", file: current },
		base: base === undefined ? undefined : Result.succeed(base),
	};
}

function write(
	content: string,
	current: CurrentFile | undefined,
	locked: {
		readonly managed?: LockfileArtifact;
		readonly next?: LockfileArtifact;
		readonly base?: string;
	} = {},
): WriteObservation {
	const planned = {
		artifactId: "project:file:a.json",
		content,
		path: "a.json",
	};

	return {
		planned,
		file: planned,
		attribute: undefined,
		observed:
			current === undefined
				? { _tag: "Absent" }
				: { _tag: "Present", file: current },
		nextHash: `hash:${content}`,
		previous: locked.managed,
		managed: locked.managed,
		next: locked.next,
		starter: undefined,
		base: locked.base === undefined ? undefined : Result.succeed(locked.base),
		relocated: planned.path,
	};
}

function decided(
	outcome: Result.Result<{ readonly decision: Decision }, unknown>,
) {
	if (Result.isFailure(outcome)) throw outcome.failure;

	const { decision } = outcome.success;
	return {
		tag: decision._tag,
		observed:
			decision.observed._tag === "Present"
				? decision.observed.file.hash
				: decision.observed._tag,
		guarded: decision.guard?.reason,
		refused:
			decision._tag === "Refuse"
				? [decision.refusal.reason, decision.refusal.resolvedBy]
				: undefined,
		content: decision._tag === "Write" ? decision.content : undefined,
	};
}

interface Case<Observation> {
	readonly name: string;
	readonly observation: Observation;
	readonly requested: ResolutionPolicy | undefined;
	readonly expected: Readonly<Record<string, unknown>>;
}

const policy = (requested?: ResolutionPolicy) =>
	makePolicy(requested, undefined, undefined);

describe("removal decisions", () => {
	const managed = artifact("old.txt", "hash:old\n");
	it.each<Case<RemovalObservation>>([
		{
			name: "removes a clean managed file and guards its hash",
			observation: removal({ previous: managed }, file("old\n")),
			requested: undefined,
			expected: {
				tag: "Remove",
				observed: "hash:old\n",
				guarded: "managed-file-modified",
			},
		},
		{
			name: "refuses an edited managed file",
			observation: removal({ previous: managed }, file("edited\n")),
			requested: undefined,
			expected: {
				tag: "Refuse",
				refused: ["managed-file-modified", ["forge"]],
			},
		},
		{
			name: "removes an edited managed file under the forge policy",
			observation: removal({ previous: managed }, file("edited\n")),
			requested: "forge",
			expected: { tag: "Remove", guarded: "managed-file-modified" },
		},
		{
			name: "retains a file the user took over",
			observation: removal(
				{ previous: { ...managed, owner: "user" } },
				file("edited\n"),
			),
			requested: undefined,
			expected: { tag: "Keep" },
		},
		{
			name: "refuses an unmanaged file",
			observation: removal({}, file("mine\n")),
			requested: undefined,
			expected: {
				tag: "Refuse",
				refused: ["unmanaged-file-exists", ["user", "forge"]],
			},
		},
		{
			name: "removes an edited module marker at a removed root",
			observation: removal(
				{
					previous: managed,
					attribute: "module-marker",
					atRemovedRoot: true,
				},
				file("edited\n"),
			),
			requested: undefined,
			expected: { tag: "Remove", guarded: "managed-file-modified" },
		},
		{
			name: "writes back the user's residue of a json surface",
			observation: removal(
				{
					previous: artifact("old.txt", "hash:base", {
						hash: "hash:base",
						mergeKind: "json",
					}),
				},
				file('{"forge":1,"user":2}\n'),
				'{"forge":1}\n',
			),
			requested: undefined,
			expected: {
				tag: "Write",
				guarded: "managed-file-modified",
				content: '{"user":2}\n',
			},
		},
	])("$name", ({ observation, requested, expected }) => {
		expect(
			decided(decideRemoval(observation, policy(requested), relocate)),
		).toMatchObject(expected);
	});
});

describe("write decisions", () => {
	const rendered = artifact("a.json", "hash:old\n");
	const next = artifact("a.json", "hash:new\n");
	const base = { hash: "hash:base", mergeKind: "json" as const };
	const surface = artifact("a.json", "hash:base", base);
	const nextSurface = artifact("a.json", "hash:next", {
		hash: "hash:next",
		mergeKind: "json",
	});

	it.each<Case<WriteObservation>>([
		{
			name: "writes an absent file and guards its absence",
			observation: write("new\n", undefined, { next }),
			requested: undefined,
			expected: {
				tag: "Write",
				observed: "Absent",
				guarded: "unmanaged-file-exists",
			},
		},
		{
			name: "keeps a file that already holds the render",
			observation: write("new\n", file("new\n"), { managed: rendered, next }),
			requested: undefined,
			expected: { tag: "Keep", guarded: "managed-file-modified" },
		},
		{
			name: "overwrites a clean managed file and guards its hash",
			observation: write("new\n", file("old\n"), { managed: rendered, next }),
			requested: undefined,
			expected: {
				tag: "Write",
				observed: "hash:old\n",
				guarded: "managed-file-modified",
			},
		},
		{
			name: "refuses an edited managed file",
			observation: write("new\n", file("edited\n"), {
				managed: rendered,
				next,
			}),
			requested: undefined,
			expected: {
				tag: "Refuse",
				refused: ["managed-file-modified", ["user", "forge"]],
			},
		},
		{
			name: "refuses an unmanaged file",
			observation: write("new\n", file("mine\n"), { next }),
			requested: undefined,
			expected: {
				tag: "Refuse",
				refused: ["unmanaged-file-exists", ["user", "forge"]],
			},
		},
		{
			name: "keeps an unmanaged file the user chose and guards it",
			observation: write("new\n", file("mine\n"), { next }),
			requested: "user",
			expected: { tag: "Keep", guarded: "managed-file-modified" },
		},
		{
			name: "keeps an edited text file whose stored render is next and guards it",
			observation: write("new\n", file("edited\n"), {
				managed: artifact("a.json", "hash:edited\n", {
					hash: "hash:new\n",
					mergeKind: "text",
				}),
				next: artifact("a.json", "hash:new\n", {
					hash: "hash:new\n",
					mergeKind: "text",
				}),
			}),
			requested: undefined,
			expected: {
				tag: "Keep",
				observed: "hash:edited\n",
				guarded: "managed-file-modified",
			},
		},
		{
			name: "merges a surface edited on another key and guards it",
			observation: write(
				'{"forge":"next","user":"base"}\n',
				file('{"forge":"base","user":"local"}\n'),
				{
					managed: surface,
					next: nextSurface,
					base: '{"forge":"base","user":"base"}\n',
				},
			),
			requested: undefined,
			expected: {
				tag: "Write",
				guarded: "managed-file-modified",
				content: '{"forge":"next","user":"local"}\n',
			},
		},
	])("$name", ({ observation, requested, expected }) => {
		expect(
			decided(decideWrite(observation, policy(requested), undefined)),
		).toMatchObject(expected);
	});

	it("fails with the base read failure where the merge opens the base", () => {
		const observation: WriteObservation = {
			...write('{"forge":"next"}\n', file('{"forge":"local"}\n'), {
				managed: surface,
				next: nextSurface,
			}),
			base: Result.fail(
				new ForgeError({ path: "base", message: "Invalid Base Hash" }),
			),
		};

		const outcome = decideWrite(observation, policy(), undefined);
		expect(Result.isFailure(outcome) && outcome.failure.message).toBe(
			"Managed Base Read Failed: a.json",
		);
	});
});
