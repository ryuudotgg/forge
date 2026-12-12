import type {
	ApplyConflict,
	ApplyResolution,
	ConflictResolution,
	ResolutionPolicy,
} from "../apply";

export const resolutions: ReadonlyArray<ConflictResolution> = ["user", "forge"];

export interface Policy {
	readonly requested: ResolutionPolicy;
	readonly whole: Exclude<ResolutionPolicy, "user-files">;
	readonly removedRoots: ReadonlyArray<string> | undefined;
	readonly requests: ReadonlyMap<string, ApplyResolution>;
}

export function makePolicy(
	requested: ResolutionPolicy | undefined,
	removedRoots: ReadonlyArray<string> | undefined,
	requests: Readonly<Record<string, ApplyResolution>> | undefined,
): Policy {
	const policy = requested ?? "refuse";
	return {
		requested: policy,
		whole: policy === "user-files" ? "user" : policy,
		removedRoots,
		requests: new Map(Object.entries(requests ?? {})),
	};
}

export function inRemovedRoot(policy: Policy, path: string): boolean {
	return (policy.removedRoots ?? []).some(
		(root) => path === root || path.startsWith(`${root}/`),
	);
}

export function policyFor(
	policy: Policy,
	path: string,
	requested: ResolutionPolicy = policy.whole,
): ResolutionPolicy {
	return requested === "forge" &&
		policy.removedRoots !== undefined &&
		!inRemovedRoot(policy, path)
		? "refuse"
		: requested;
}

export function resolvedByFor(
	policy: Policy,
	path: string,
	keepUser: boolean,
): ReadonlyArray<ConflictResolution> {
	return resolutions.filter((resolution) =>
		resolution === "user"
			? keepUser
			: policyFor(policy, path, resolution) === resolution,
	);
}

export function mergeResolutionFor(
	policy: Policy,
	path: string,
): ConflictResolution | undefined {
	const resolved = policyFor(policy, path);
	return resolved === "refuse"
		? undefined
		: resolved === "user"
			? "user"
			: "forge";
}

export function conflictResolutionFor(
	policy: Policy,
	path: string,
): ConflictResolution | undefined {
	return policy.requested === "user-files"
		? undefined
		: mergeResolutionFor(policy, path);
}

function conflictValuesEqual(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (Array.isArray(left) && Array.isArray(right))
		return (
			left.length === right.length &&
			left.every((value, index) => conflictValuesEqual(value, right[index]))
		);

	if (!isRecord(left) || !isRecord(right)) return false;

	const leftKeys = Object.keys(left);
	return (
		leftKeys.length === Object.keys(right).length &&
		leftKeys.every(
			(key) =>
				Object.hasOwn(right, key) && conflictValuesEqual(left[key], right[key]),
		)
	);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface Resolver {
	readonly resolve: (
		path: string,
		label?: string,
		conflict?: ApplyConflict,
	) => ConflictResolution | undefined;
	readonly consumed: ReadonlyArray<string>;
}

export function resolver(policy: Policy): Resolver {
	const consumed: Array<string> = [];
	return {
		consumed,
		resolve: (path, label = path, conflict) => {
			const request = policy.requests.get(label);
			if (request === undefined)
				return label === path
					? mergeResolutionFor(policy, path)
					: conflictResolutionFor(policy, path);

			consumed.push(label);

			if (
				conflict !== undefined &&
				"expected" in request &&
				(!conflictValuesEqual(request.expected.user, conflict.user) ||
					!conflictValuesEqual(request.expected.forge, conflict.forge))
			)
				return undefined;

			return request.resolution;
		},
	};
}
