import { constants } from "node:os";
import { log } from "@clack/prompts";
import { NodeServices } from "@effect/platform-node";
import { CliVersion, CoreLive } from "@ryuugg/core";
import {
	Cause,
	type Effect,
	Exit,
	Fiber,
	Layer,
	ManagedRuntime,
	Option,
} from "effect";
import { version } from "../package.json" with { type: "json" };

export const cliLayer = CoreLive.pipe(
	Layer.provide(Layer.succeed(CliVersion, { version })),
	Layer.provideMerge(NodeServices.layer),
);

export type CliServices = Layer.Success<typeof cliLayer>;
type CliRuntime = ManagedRuntime.ManagedRuntime<CliServices, never>;

let activeRuntime: CliRuntime | undefined;
let processRuntime: CliRuntime | undefined;
let runningFiber: Fiber.Fiber<unknown, unknown> | undefined;
let stopSignal: NodeJS.Signals | undefined;

const stopSignals: ReadonlyArray<NodeJS.Signals> = ["SIGINT", "SIGTERM"];

function exitForSignal(signal: NodeJS.Signals): never {
	log.warn("Forge stopped before it finished.");
	process.exit(128 + constants.signals[signal]);
}

function stop(signal: NodeJS.Signals) {
	if (stopSignal !== undefined || runningFiber === undefined)
		exitForSignal(signal);

	stopSignal = signal;
	runningFiber.interruptUnsafe();
}

export function makeCliRuntime(): CliRuntime {
	return ManagedRuntime.make(cliLayer);
}

function sharedProcessRuntime(): CliRuntime {
	processRuntime ??= makeCliRuntime();
	return processRuntime;
}

export async function withCliRuntime<A>(
	run: () => Promise<A>,
	runtime: CliRuntime = makeCliRuntime(),
): Promise<A> {
	if (activeRuntime !== undefined)
		throw new Error("CLI Runtime Already Active: nested command execution.");

	activeRuntime = runtime;
	for (const signal of stopSignals) process.on(signal, stop);
	try {
		return await run();
	} finally {
		for (const signal of stopSignals) process.off(signal, stop);
		activeRuntime = undefined;
		await runtime.dispose();
	}
}

export async function runCliEffect<A, E>(
	effect: Effect.Effect<A, E, CliServices>,
): Promise<Exit.Exit<A, E>> {
	const runtime = activeRuntime ?? sharedProcessRuntime();
	const fiber = runtime.runFork(effect);
	runningFiber = fiber;
	const exit = await runtime.runPromise(Fiber.await(fiber));
	runningFiber = undefined;

	if (stopSignal !== undefined) exitForSignal(stopSignal);

	return exit;
}

export async function runCliEffectValue<A, E>(
	effect: Effect.Effect<A, E, CliServices>,
): Promise<A> {
	const exit = await runCliEffect(effect);
	if (Exit.isSuccess(exit)) return exit.value;
	throw failureFromCause(exit.cause);
}

export function failureFromCause<E>(cause: Cause.Cause<E>): E {
	const failure = Cause.findErrorOption(cause);
	if (Option.isSome(failure)) return failure.value;

	const defect = Cause.squash(cause);
	log.error(
		"We couldn't complete this command because an unexpected error occurred.",
	);

	console.error(defect);
	process.exit(1);
}
