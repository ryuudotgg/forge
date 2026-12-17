import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { join } from "node:path";
import { Context, Effect, FileSystem, Layer, Option, Schema } from "effect";
import { commandLabel, ForgeError, formatCause } from "./errors";

export const PROJECT_LOCK_PATH = ".forge/command.lock";

const PROJECT_LOCK_TAKEOVER_PATH = `${PROJECT_LOCK_PATH}.takeover`;

const LockHolderSchema = Schema.Struct({
	pid: Schema.Int,
	host: Schema.String,
	command: Schema.Array(Schema.String),
});

export type LockHolder = typeof LockHolderSchema.Type;

export const decodeHolder = Schema.decodeUnknownOption(
	Schema.fromJsonString(LockHolderSchema),
);

export type LockAcquisition =
	| { readonly _tag: "Unmanaged" }
	| { readonly _tag: "Acquired"; readonly createdDirectory?: boolean }
	| { readonly _tag: "TookOver"; readonly previous: LockHolder };

type LockClaim = LockAcquisition | { readonly _tag: "Contended" };

const CLAIM_ATTEMPTS = 3;

export function processRunning(pid: number) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return !(
			error instanceof Error &&
			"code" in error &&
			error.code === "ESRCH"
		);
	}
}

const makeProjectLock = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;

	const lockFailed = (projectRoot: string) => (cause: unknown) =>
		new ForgeError({
			path: join(projectRoot, PROJECT_LOCK_PATH),
			message: `Command Lock Failed: ${formatCause(cause)}`,
			cause,
		});

	const publish = Effect.fn("ProjectLock.publish")(function* (
		projectRoot: string,
		path: string,
		holder: LockHolder,
	) {
		const draft = join(projectRoot, `${PROJECT_LOCK_PATH}.${randomUUID()}`);
		return yield* fs.writeFileString(draft, `${JSON.stringify(holder)}\n`).pipe(
			Effect.andThen(fs.link(draft, path)),
			Effect.as(true),
			Effect.catchTag("PlatformError", (error) =>
				error.reason._tag === "AlreadyExists" ||
				error.reason._tag === "NotFound"
					? Effect.succeed(false)
					: Effect.fail(lockFailed(projectRoot)(error)),
			),
			Effect.ensuring(fs.remove(draft, { force: true }).pipe(Effect.ignore)),
		);
	});

	const readLock = Effect.fn("ProjectLock.readLock")(function* (
		projectRoot: string,
		relative = PROJECT_LOCK_PATH,
	) {
		return yield* fs.readFileString(join(projectRoot, relative)).pipe(
			Effect.map(Option.some),
			Effect.catchTag("PlatformError", (error) =>
				error.reason._tag === "NotFound"
					? Effect.succeed(Option.none<string>())
					: Effect.fail(lockFailed(projectRoot)(error)),
			),
		);
	});

	const clearStranded = Effect.fn("ProjectLock.clearStranded")(function* (
		projectRoot: string,
		takeover: string,
		stranded: string,
	) {
		const aside = join(projectRoot, `${PROJECT_LOCK_PATH}.${randomUUID()}`);
		const moved = yield* fs.rename(takeover, aside).pipe(
			Effect.as(true),
			Effect.catchTag("PlatformError", (error) =>
				error.reason._tag === "NotFound"
					? Effect.succeed(false)
					: Effect.fail(lockFailed(projectRoot)(error)),
			),
		);

		if (!moved) return;

		const taken = yield* fs
			.readFileString(aside)
			.pipe(Effect.mapError(lockFailed(projectRoot)));

		if (taken !== stranded) yield* fs.link(aside, takeover).pipe(Effect.ignore);

		yield* fs
			.remove(aside, { force: true })
			.pipe(Effect.mapError(lockFailed(projectRoot)));
	});

	const takeOver = Effect.fn("ProjectLock.takeOver")(function* (
		projectRoot: string,
		holder: LockHolder,
		stale: string,
		previous: LockHolder,
	) {
		const path = join(projectRoot, PROJECT_LOCK_PATH);
		const takeover = join(projectRoot, PROJECT_LOCK_TAKEOVER_PATH);
		if (!(yield* publish(projectRoot, takeover, holder))) {
			const stranded = yield* readLock(projectRoot, PROJECT_LOCK_TAKEOVER_PATH);
			const owner = Option.flatMap(stranded, decodeHolder);
			if (
				Option.isSome(stranded) &&
				Option.isSome(owner) &&
				owner.value.host === holder.host &&
				!processRunning(owner.value.pid)
			)
				yield* clearStranded(projectRoot, takeover, stranded.value);

			return { _tag: "Contended" } satisfies LockClaim;
		}

		return yield* Effect.gen(function* () {
			const current = yield* readLock(projectRoot);
			if (Option.isSome(current) && current.value !== stale)
				return { _tag: "Contended" } satisfies LockClaim;

			if (Option.isSome(current))
				yield* fs.remove(path).pipe(Effect.mapError(lockFailed(projectRoot)));

			return (yield* publish(projectRoot, path, holder))
				? ({ _tag: "TookOver", previous } satisfies LockAcquisition)
				: ({ _tag: "Contended" } satisfies LockClaim);
		}).pipe(
			Effect.ensuring(fs.remove(takeover, { force: true }).pipe(Effect.ignore)),
		);
	});

	const claim = Effect.fn("ProjectLock.claim")(function* (
		projectRoot: string,
		holder: LockHolder,
	) {
		const path = join(projectRoot, PROJECT_LOCK_PATH);
		if (yield* publish(projectRoot, path, holder))
			return { _tag: "Acquired" } satisfies LockAcquisition;

		const read = yield* readLock(projectRoot);
		if (Option.isNone(read)) return { _tag: "Contended" } satisfies LockClaim;

		const current = decodeHolder(read.value);
		if (Option.isNone(current))
			return yield* new ForgeError({
				path,
				message:
					"We can't tell whether another Forge command is running in this project, because .forge/command.lock is unreadable. If none is running, delete that file and try again.",
			});

		const previous = current.value;
		if (previous.host !== holder.host)
			return yield* new ForgeError({
				path,
				message: `Another Forge command (${commandLabel(previous.command)}) is running in this project on ${previous.host}. If it has stopped, delete .forge/command.lock and try again.`,
			});

		if (previous.pid === holder.pid)
			return { _tag: "Acquired" } satisfies LockAcquisition;

		if (processRunning(previous.pid))
			return yield* new ForgeError({
				path,
				message: `Another Forge command (${commandLabel(previous.command)}) is running in this project. Wait for it to finish, then try again. If it isn't running, delete .forge/command.lock.`,
			});

		return yield* takeOver(projectRoot, holder, read.value, previous);
	});

	const acquire = Effect.fn("ProjectLock.acquire")(function* (
		projectRoot: string,
		command: ReadonlyArray<string>,
		options?: { readonly create: boolean },
	) {
		const failed = lockFailed(projectRoot);
		const directory = join(projectRoot, ".forge");
		const info = yield* fs
			.lstat(directory)
			.pipe(
				Effect.catchTag("PlatformError", (error) =>
					error.reason._tag === "NotFound"
						? Effect.undefined
						: Effect.fail(failed(error)),
				),
			);

		if (info?.type === "SymbolicLink")
			return yield* new ForgeError({
				path: directory,
				message: "Forge can't lock a symlinked .forge directory.",
			});

		if (!info) {
			if (!options?.create)
				return { _tag: "Unmanaged" } satisfies LockAcquisition;

			yield* fs.makeDirectory(directory).pipe(Effect.mapError(failed));
		}

		const holder = {
			pid: process.pid,
			host: hostname(),
			command: [...command],
		};

		for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
			const claimed = yield* claim(projectRoot, holder);
			if (claimed._tag === "Acquired")
				return { ...claimed, createdDirectory: !info };

			if (claimed._tag !== "Contended") return claimed;
		}

		return yield* new ForgeError({
			path: join(projectRoot, PROJECT_LOCK_PATH),
			message:
				"Another Forge command started in this project at the same time. Run yours again once it finishes. If this keeps happening, delete .forge/command.lock.takeover.",
		});
	});

	return { acquire };
});

type ProjectLockService = Effect.Success<typeof makeProjectLock>;

export class ProjectLock extends Context.Service<
	ProjectLock,
	ProjectLockService
>()("ProjectLock") {
	static readonly Default = Layer.effect(ProjectLock, makeProjectLock);
	static readonly acquire = (
		...args: Parameters<ProjectLockService["acquire"]>
	) => ProjectLock.use((service) => service.acquire(...args));
}
