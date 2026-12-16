export type RequiredEnv =
	| {
			readonly name: string;
			readonly format:
				| "url"
				| "http-url"
				| "callback-url"
				| "redis-url"
				| "string"
				| "sqlite"
				| "web-origin"
				| "nonempty"
				| "trimmed";
	  }
	| {
			readonly name: string;
			readonly format: "secret";
			readonly minimum: number;
	  };

export const workosFields = {
	clientId: { name: "WORKOS_CLIENT_ID", format: "trimmed" },
	password: { name: "WORKOS_COOKIE_PASSWORD", format: "secret", minimum: 32 },
	redirect: { name: "NEXT_PUBLIC_WORKOS_REDIRECT_URI", format: "callback-url" },
} satisfies Record<string, RequiredEnv>;

const callbackPattern = String.raw`/^https?:\/\/[^/?#@\\\s]+\/callback$/.test(value)`;
export function callbackUrl(separator = " ") {
	return `URL.canParse(value) &&${separator}${callbackPattern}`;
}

export const redisUrl: RequiredEnv = { name: "REDIS_URL", format: "redis-url" };

const redisUrlCheck = String.raw`try {
  const url = new URL(value);
  decodeURIComponent(url.username);
  decodeURIComponent(url.password);

  return (
    (url.protocol === "redis:" || url.protocol === "rediss:") &&
    url.hostname !== "" &&
    !url.hostname.includes("%") &&
    url.port !== "0" &&
    !/\s/.test(value) &&
    /^\/?\d*$/.test(url.pathname)
  );
} catch {
  return false;
}`;

export function redisValidation(indent: string) {
	return redisUrlCheck.replaceAll(/\n(?!\n)/g, `\n${indent}`);
}

const authSecret: RequiredEnv = {
	name: "AUTH_SECRET",
	format: "secret",
	minimum: 32,
};

const appOriginUrl: RequiredEnv = { name: "APP_ORIGIN", format: "http-url" };
export const webUrl: RequiredEnv = { name: "WEB_URL", format: "web-origin" };
export const workerSecret: RequiredEnv = {
	name: "WORKER_SECRET",
	format: "nonempty",
};

export function authRequiredFields(standalone: boolean) {
	return { authSecret, appOriginUrl, ...(standalone ? { webUrl } : {}) };
}

export function httpProtocol(url: string) {
	return `${url}?.protocol === "http:" || ${url}?.protocol === "https:"`;
}

export function envSchema(field: RequiredEnv): string {
	switch (field.format) {
		case "redis-url":
			return `z
.string()
.optional()
.refine((value) => {
  if (value === undefined)
    return ["development", "test"].includes(process.env.NODE_ENV ?? "");

  ${redisValidation("  ")}
})`;

		case "callback-url":
			return `z
.string()
.refine(
  (value) =>
    ${callbackUrl("\n    ")},
)`;

		case "http-url":
		case "url":
		case "web-origin":
			return "z.url()";

		case "trimmed":
			return "z.string().trim().min(1)";

		case "sqlite":
		case "string":
			return "z.string()";

		case "nonempty":
			return "z.string().min(1)";

		case "secret":
			return `z
.string()
.trim()
.min(${field.minimum}, "${field.name} must be at least ${field.minimum} characters")`;
	}
}

export function serverField(field: RequiredEnv): string {
	return `${field.name}: ${envSchema(field).replaceAll(/\n(?!\n)/g, "\n      ")},`;
}
