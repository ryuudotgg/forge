import { Schema } from "effect";
import { parse } from "smol-toml";

const flyConfig = Schema.Struct({
	build: Schema.Struct({
		dockerfile: Schema.String,
		ignorefile: Schema.String,
	}),
	env: Schema.Struct({ PORT: Schema.String }),
	http_service: Schema.Struct({
		internal_port: Schema.Int,
		force_https: Schema.Boolean,
		checks: Schema.Tuple([
			Schema.Struct({ method: Schema.Literal("GET"), path: Schema.String }),
		]),
	}),
});

export function parseFlyConfig(text: string) {
	const settings = parse(text);
	const config = Schema.decodeUnknownSync(flyConfig)(settings);
	if (config.env.PORT !== String(config.http_service.internal_port))
		throw new Error("Fly Port Mismatch: PORT must match internal_port.");

	return { settings, config };
}
