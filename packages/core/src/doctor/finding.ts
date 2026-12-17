type Code =
	| "invalid-config"
	| "manager-mismatch"
	| "unsupported-node"
	| "incompatible-peer"
	| "missing-env"
	| "invalid-lock"
	| "missing-base"
	| "interrupted-run"
	| "unverified";

export function finding(
	code: Code,
	path: string,
	message: string,
	action: string,
) {
	const severity: "warning" | "error" =
		code === "unverified" ? "warning" : "error";

	return { code, severity, path, message, action };
}

export type Finding = ReturnType<typeof finding>;
