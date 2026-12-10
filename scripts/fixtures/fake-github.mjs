import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repo = "/repos/ryuudotgg/forge";
const origin = process.env.FORGE_TEST_ORIGIN;
const pullsFile = process.env.FORGE_TEST_PULLS;
const refStatus = process.env.FORGE_TEST_REF_STATUS;
const identity = {
	GIT_AUTHOR_NAME: "GitHub",
	GIT_AUTHOR_EMAIL: "noreply@github.com",
	GIT_COMMITTER_NAME: "GitHub",
	GIT_COMMITTER_EMAIL: "noreply@github.com",
};

const git = (args, options = {}) =>
	execFileSync("git", ["--git-dir", origin, ...args], {
		encoding: "utf8",
		stdio: "pipe",
		...options,
		env: { ...process.env, ...identity, ...options.env },
	}).trim();

const attempt = (args, options) => {
	try {
		return git(args, options);
	} catch {
		return undefined;
	}
};

const pulls = () =>
	existsSync(pullsFile) ? JSON.parse(readFileSync(pullsFile, "utf8")) : [];

const savePulls = (list) => writeFileSync(pullsFile, JSON.stringify(list));

function writeTree(base, entries) {
	const dir = mkdtempSync(join(tmpdir(), "forge-fake-tree-"));
	const env = { GIT_INDEX_FILE: join(dir, "index") };
	try {
		git(["read-tree", base], { env });
		if (
			entries.some(
				({ sha }) =>
					sha !== null && attempt(["cat-file", "-e", sha]) === undefined,
			)
		)
			return undefined;

		const lines = entries.map(({ path, mode, sha }) =>
			sha === null ? `0 ${"0".repeat(40)}\t${path}` : `${mode} ${sha}\t${path}`,
		);

		git(["update-index", "--index-info"], {
			env,
			input: `${lines.join("\n")}\n`,
		});

		return git(["write-tree"], { env });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function advanceMain() {
	const main = git(["rev-parse", "refs/heads/main"]);
	const next = git([
		"commit-tree",
		`${main}^{tree}`,
		"-p",
		main,
		"-m",
		"feat: merged during the run",
	]);

	git(["update-ref", "refs/heads/main", next, main]);
}

if (process.env.FORGE_TEST_NOW) {
	const now = Date.parse(process.env.FORGE_TEST_NOW);
	const RealDate = Date;
	globalThis.Date = class extends RealDate {
		constructor(...args) {
			super(...(args.length === 0 ? [now] : args));
		}

		static now() {
			return now;
		}
	};
}

globalThis.fetch = async (input, init = {}) => {
	const url = new URL(String(input));
	const method = init.method ?? "GET";
	const body =
		typeof init.body === "string" ? JSON.parse(init.body) : undefined;

	appendFileSync(
		process.env.FORGE_TEST_REQUESTS,
		`${JSON.stringify({ method, url: url.href, body })}\n`,
	);

	const path = url.pathname;
	if (url.host === "registry.npmjs.org")
		return new Response(null, { status: 404 });

	if (
		body !== undefined &&
		new Headers(init.headers).get("content-type") !== "application/json"
	)
		return new Response("Body Is Not JSON", { status: 415 });

	if (path.startsWith(`${repo}/releases/tags/`))
		return new Response(null, { status: 404 });

	if (method === "POST" && path === `${repo}/releases`)
		return Response.json({ id: 1 }, { status: 201 });

	if (method === "GET" && path.startsWith(`${repo}/git/ref/heads/`)) {
		const sha = attempt([
			"rev-parse",
			"--verify",
			"--quiet",
			`refs/heads/${path.slice(`${repo}/git/ref/heads/`.length)}`,
		]);

		return sha
			? Response.json({ object: { sha } })
			: new Response(null, { status: 404 });
	}

	if (method === "POST" && path === `${repo}/git/blobs`)
		return Response.json(
			{
				sha: git(["hash-object", "-w", "--stdin"], {
					input: Buffer.from(body.content, body.encoding),
				}),
			},
			{ status: 201 },
		);

	if (method === "POST" && path === `${repo}/git/trees`) {
		const sha = writeTree(body.base_tree, body.tree);
		return sha
			? Response.json({ sha }, { status: 201 })
			: Response.json({ message: "Invalid tree info" }, { status: 422 });
	}

	if (method === "POST" && path === `${repo}/git/commits`) {
		const parents = body.parents.flatMap((parent) => ["-p", parent]);
		return Response.json(
			{ sha: git(["commit-tree", body.tree, ...parents, "-m", body.message]) },
			{ status: 201 },
		);
	}

	if (method === "GET" && path.startsWith(`${repo}/git/commits/`)) {
		const [tree, parents = ""] = git([
			"show",
			"-s",
			"--format=%T%n%P",
			path.split("/").at(-1),
		]).split("\n");

		return Response.json({
			tree: { sha: tree },
			parents: parents
				.split(" ")
				.filter(Boolean)
				.map((sha) => ({ sha })),
		});
	}

	if (method === "GET" && path.startsWith(`${repo}/commits/`)) {
		if (process.env.FORGE_TEST_ADVANCE_MAIN === "1") advanceMain();

		return Response.json({
			commit: {
				verification: { verified: process.env.FORGE_TEST_UNSIGNED !== "1" },
			},
		});
	}

	if (method === "POST" && path === `${repo}/git/refs`) {
		if (refStatus)
			return Response.json(
				{ message: "Reference update failed" },
				{ status: Number(refStatus) },
			);

		return attempt(["update-ref", body.ref, body.sha, ""]) === undefined
			? Response.json({ message: "Reference already exists" }, { status: 422 })
			: Response.json({}, { status: 201 });
	}

	if (method === "PATCH" && path.startsWith(`${repo}/git/refs/heads/`)) {
		if (refStatus)
			return Response.json(
				{ message: "Reference update failed" },
				{ status: Number(refStatus) },
			);

		const ref = `refs/heads/${path.slice(`${repo}/git/refs/heads/`.length)}`;
		const old = git(["rev-parse", ref]);
		if (
			body.force !== true &&
			attempt(["merge-base", "--is-ancestor", old, body.sha]) === undefined
		)
			return Response.json(
				{ message: "Update is not a fast forward" },
				{ status: 422 },
			);

		git(["update-ref", ref, body.sha, old]);
		return Response.json({});
	}

	if (method === "GET" && path === `${repo}/pulls`)
		return Response.json(
			pulls().filter(
				(pull) =>
					pull.state === url.searchParams.get("state") &&
					pull.head === url.searchParams.get("head") &&
					pull.base === url.searchParams.get("base"),
			),
		);

	if (method === "POST" && path === `${repo}/pulls`) {
		const list = pulls();
		const pull = {
			number: list.length + 1,
			title: body.title,
			body: body.body,
			head: `ryuudotgg:${body.head}`,
			base: body.base,
			state: "open",
		};

		savePulls([...list, pull]);
		return Response.json(pull, { status: 201 });
	}

	if (method === "POST" && /\/pulls\/\d+\/requested_reviewers$/.test(path))
		return Response.json({}, { status: 201 });

	if (method === "PATCH" && path.startsWith(`${repo}/pulls/`)) {
		const number = Number(path.split("/").at(-1));
		savePulls(
			pulls().map((pull) =>
				pull.number === number ? { ...pull, ...body } : pull,
			),
		);

		return Response.json({ number });
	}

	return new Response(`Unexpected Request: ${method} ${url.href}`, {
		status: 500,
	});
};
