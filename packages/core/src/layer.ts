import { realpath } from "node:fs/promises";
import { Effect, FileSystem, Layer, PlatformError } from "effect";
import { Apply } from "./apply";
import { CommandProbe } from "./command";
import { ConfigStore } from "./config";
import { Environment } from "./environment";
import { Planner } from "./planner";
import { ProjectLock } from "./project-lock";
import { Renderer } from "./renderer";
import { State } from "./state";
import { Subprocess } from "./subprocess";

const commandProbeLive = CommandProbe.Default.pipe(
	Layer.provide(Subprocess.Default),
);

const baseCoreLive = Layer.mergeAll(
	Apply.Default,
	commandProbeLive,
	ConfigStore.Default,
	Environment.Default,
	ProjectLock.Default,
	Renderer.Default,
	State.Default,
	Subprocess.Default,
);

export const CoreLive = Planner.Default.pipe(Layer.provideMerge(baseCoreLive));

function nativeRealPath(fs: FileSystem.FileSystem) {
	return (path: string) =>
		Effect.tryPromise(() => realpath(path)).pipe(
			Effect.catch(({ cause }) => {
				if (
					!(
						cause instanceof Error &&
						"code" in cause &&
						cause.code === "ENOENT"
					)
				)
					return fs.realPath(path);

				return Effect.fail(
					PlatformError.systemError({
						_tag: "NotFound",
						module: "FileSystem",
						method: "realPath",
						pathOrDescriptor: path,
						syscall: "realpath",
						cause,
					}),
				);
			}),
		);
}

export const NativeRealPath = Layer.effect(
	FileSystem.FileSystem,
	Effect.map(FileSystem.FileSystem, (fs) => ({
		...fs,
		realPath: nativeRealPath(fs),
	})),
);
