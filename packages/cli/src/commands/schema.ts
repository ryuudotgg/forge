import { createConfigJsonSchema } from "@ryuugg/generators";

export async function runSchema() {
	console.log(JSON.stringify(createConfigJsonSchema(), null, 2));
}
