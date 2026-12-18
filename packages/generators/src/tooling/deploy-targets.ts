import { type ForgeConfig, hasAddon, type OptionalAddon } from "../config";
import { deploymentBinaries, versions } from "../versions";

interface Target {
	readonly token: string;
	readonly variables: readonly string[];
	readonly directory: "server" | "mobile" | "root";
	readonly setup: string;
	readonly command: string;
	readonly configure: string;
	readonly verify: string;
}

function installCli({ name, version }: { name: string; version: string }) {
	return `npm install --ignore-scripts --global --prefix "$RUNNER_TEMP/cli" ${name}@${version}`;
}

function installBinary(binary: keyof typeof deploymentBinaries) {
	const { url, sha256 } = deploymentBinaries[binary];
	return [
		'cd "$RUNNER_TEMP"',
		`curl -fsSL ${url} -o ${binary}.tar.gz`,
		`echo "${sha256}  ${binary}.tar.gz" | sha256sum --check`,
		`tar -xzf ${binary}.tar.gz ${binary}`,
	].join("\n");
}

const targets = {
	"cloudflare-api": {
		token: "CLOUDFLARE_API_TOKEN",
		variables: ["CLOUDFLARE_ACCOUNT_ID"],
		directory: "server",
		setup: "test -f wrangler.jsonc",
		command: "pnpm deploy:worker",
		configure:
			"Grant the token Workers Scripts edit access for the account. Confirm the Worker name in `wrangler.jsonc`.",
		verify:
			"Check that `GET /` returns HTTP 200 on the Worker URL. To roll back, open the Worker's **Deployments** tab and restore the last working version.",
	},
	"expo-eas": {
		token: "EXPO_TOKEN",
		variables: [],
		directory: "mobile",
		setup: [
			`node -e '
  const { expo } = require("./app.json")
  if (!expo?.owner || !expo.android?.package || !expo.extra?.eas?.projectId)
    throw new Error("Link the EAS project and set the Android package in app.json.")
'`,
			installCli(versions.easCli),
		].join("\n"),
		command:
			'"$RUNNER_TEMP/cli/bin/eas" build --profile preview --platform android --non-interactive --wait',
		configure:
			"Link the existing EAS project and commit the updated `app.json`. Configure Android signing credentials in EAS first. The workflow waits for one Android preview build to finish and never submits to a store.",
		verify:
			"Install the preview from the EAS Builds page and test the API connection. To roll back, reinstall the previous working preview.",
	},
	"fly-api": {
		token: "FLY_API_TOKEN",
		variables: ["FLY_APP"],
		directory: "root",
		setup: installBinary("flyctl"),
		command: '"$RUNNER_TEMP/flyctl" deploy --remote-only --app "$FLY_APP"',
		configure: "Use a deploy token scoped to the existing Fly.io app.",
		verify:
			"Check the app with `flyctl checks list` and request `GET /`. To roll back, deploy the last working image as described in the Fly.io instructions above.",
	},
	"railway-api": {
		token: "RAILWAY_TOKEN",
		variables: ["RAILWAY_SERVICE"],
		directory: "root",
		setup: installBinary("railway"),
		command: '"$RUNNER_TEMP/railway" up --ci --service "$RAILWAY_SERVICE"',
		configure:
			"Use a project token scoped to the production environment and the ID of the existing API service.",
		verify:
			"Wait for Railway to mark the deployment active. Check that `GET /` returns HTTP 200. To roll back, choose **Rollback** on the previous successful deployment.",
	},
	"vercel-web": {
		token: "VERCEL_TOKEN",
		variables: ["VERCEL_ORG_ID", "VERCEL_PROJECT_ID"],
		directory: "root",
		setup: installCli(versions.vercelCli),
		command: '"$RUNNER_TEMP/cli/bin/vercel" deploy --prod',
		configure:
			"Use the IDs of the existing team and project. Check the project's Root Directory setting before deployment.",
		verify:
			"Open the production URL and check the home page. To roll back, use **Instant Rollback** in Vercel to restore the previous deployment.",
	},
} satisfies Partial<Record<OptionalAddon, Target>>;

export function isDeploymentProvider(
	id: OptionalAddon,
): id is keyof typeof targets {
	return Object.hasOwn(targets, id);
}

export function deploymentTarget(config: ForgeConfig) {
	if (
		config.webName === "github-deploy" ||
		config.webApps?.some((app) => app.name === "github-deploy")
	)
		return {
			issue:
				"Rename the github-deploy web app before adding the GitHub Deploy addon.",
		};

	if (!hasAddon(config, "github-ci"))
		return {
			issue:
				"github-deploy needs github-ci. Select both or add github-ci first.",
		};

	const [provider, other] = config.addons?.filter(isDeploymentProvider) ?? [];
	if (!provider || other)
		return {
			issue:
				"github-deploy needs exactly one deployment provider. Select a provider or remove github-deploy.",
		};

	return { target: targets[provider] };
}
