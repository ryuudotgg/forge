import { defineRecipe, marker } from "@ryuugg/core";

export const emailRecipes = {
	"packages/email/env.ts": defineRecipe("email/packages/email/env.ts", {
		markers: {
			KEY: marker.tokens(3),
			SENDER: marker.tokens(3),
			KEY_SCHEMA: marker.token,
			SENDER_SCHEMA: marker.token,
		},
	}),
	"packages/email/src/custom.ts": defineRecipe(
		"email/packages/email/src/custom.ts",
	),
	"packages/email/src/index.postmark.ts": defineRecipe(
		"email/packages/email/src/index.postmark.ts",
	),
	"packages/email/src/index.resend.ts": defineRecipe(
		"email/packages/email/src/index.resend.ts",
	),
	"packages/email/src/index.smtp.ts": defineRecipe(
		"email/packages/email/src/index.smtp.ts",
	),
	"packages/email/src/index.test.ts": defineRecipe(
		"email/packages/email/src/index.test.ts",
		{ markers: { CASES: marker.token, KEY: marker.token, MOCK: marker.token } },
	),
	"packages/email/src/layout.tsx": defineRecipe(
		"email/packages/email/src/layout.tsx",
	),
	"packages/email/src/messages.ts": defineRecipe(
		"email/packages/email/src/messages.ts",
		{
			markers: {
				IMPORTS: marker.token,
				MODULES: marker.token,
				PROPS: marker.token,
			},
		},
	),
	"packages/email/src/templates/invitation.tsx": defineRecipe(
		"email/packages/email/src/templates/invitation.tsx",
	),
	"packages/email/src/templates/magic-link.tsx": defineRecipe(
		"email/packages/email/src/templates/magic-link.tsx",
	),
	"packages/email/src/templates/verification-code.tsx": defineRecipe(
		"email/packages/email/src/templates/verification-code.tsx",
	),
	"packages/email/src/verification-code.test.ts": defineRecipe(
		"email/packages/email/src/verification-code.test.ts",
	),
};
