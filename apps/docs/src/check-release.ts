import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { siteDigest } from "./publish.ts";
import { verifyPublic } from "./verify-public.ts";
import { verifySite } from "./verify-site.ts";

const [mode, archive, version, integrity] = process.argv.slice(2);
assert(archive && version && integrity);
const bytes = await readFile(archive);
assert.equal(
	`sha512-${createHash("sha512").update(bytes).digest("base64")}`,
	integrity,
);

const root = await mkdtemp(join(tmpdir(), "forge-cli-"));
try {
	execFileSync("tar", ["-xzf", "-", "-C", root], { input: bytes });
	const bin = join(root, "package/dist/index.mjs");
	if (mode === "public")
		await verifyPublic("https://forge.ryuu.gg", version, bin, "dist");
	else {
		assert.equal(mode, "build");
		assert.equal(await verifySite("dist", bin), version);
		const digest = await siteDigest("dist", version);
		assert(process.env.GITHUB_OUTPUT);
		await appendFile(process.env.GITHUB_OUTPUT, `digest=${digest}\n`);
	}
} finally {
	await rm(root, { recursive: true, force: true });
}
