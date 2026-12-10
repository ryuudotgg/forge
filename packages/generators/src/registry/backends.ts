import {
	type AnnouncedBackend,
	announcedBackends,
	defineChoices,
} from "../config";
import { express } from "../frameworks/express";
import { fastify } from "../frameworks/fastify";
import { hono } from "../frameworks/hono";
import type { StandaloneBackend } from "../frameworks/standalone-backend";

export type BackendRow =
	| { readonly _tag: "SameApp" }
	| { readonly _tag: "Announced"; readonly id: AnnouncedBackend }
	| { readonly _tag: "Standalone"; readonly backend: StandaloneBackend };

export const backendRows: ReadonlyArray<BackendRow> = [
	{ _tag: "SameApp" },
	{ _tag: "Announced", id: "convex" },
	{ _tag: "Standalone", backend: hono },
	{ _tag: "Announced", id: "elysia" },
	{ _tag: "Announced", id: "uwebsockets" },
	{ _tag: "Standalone", backend: fastify },
	{ _tag: "Standalone", backend: express },
];

function rowChoice(row: BackendRow): readonly [id: string, name: string] {
	switch (row._tag) {
		case "SameApp":
			return ["self", "Same app"];

		case "Announced":
			return [row.id, announcedBackends[row.id]];

		case "Standalone":
			return [row.backend.framework.id, row.backend.framework.name];
	}
}

export function backendChoices(rows: ReadonlyArray<BackendRow>) {
	return defineChoices(Object.fromEntries(rows.map(rowChoice)), {
		aliases: { nextjs: "self", "next.js": "self" },
		unavailable: rows.flatMap((row) =>
			row._tag === "Announced" ? [row.id] : [],
		),
	});
}

export function standaloneBackendsOf(
	rows: ReadonlyArray<BackendRow>,
): ReadonlyArray<StandaloneBackend> {
	return rows.flatMap((row) =>
		row._tag === "Standalone" ? [row.backend] : [],
	);
}

export const standaloneBackendIds: ReadonlySet<string> = new Set(
	standaloneBackendsOf(backendRows).map((backend) => backend.framework.id),
);
