import { Refusal } from "@ryuugg/core";

export function refusalMessage(failure: unknown): string | undefined {
	return failure instanceof Refusal ? failure.message : undefined;
}
