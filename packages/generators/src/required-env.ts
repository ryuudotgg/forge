export type RequiredEnv =
	| {
			readonly name: string;
			readonly format:
				| "url"
				| "http-url"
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
	return `${field.name}: ${envSchema(field).replaceAll("\n", "\n      ")},`;
}
