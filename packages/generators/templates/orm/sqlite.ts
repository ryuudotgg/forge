/// <reference types="node" />

import { existsSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const workspaceMarkers = [
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];

export function sqliteFile(url: string) {
  const file = repositoryFile(url);
  return file === undefined ? url : `file:${file}`;
}

// libsql percent-decodes the path and cuts it at ? or #, so those characters are escaped.
export function sqliteUrl(url: string) {
  const file = repositoryFile(url);
  return file === undefined
    ? url
    : `file:${file.replace(/[%?#]/g, encodeURIComponent)}`;
}

function repositoryFile(url: string) {
  // CI skips env validation, so DATABASE_URL can be unset when this module loads.
  if (!url) return undefined;

  const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme !== undefined && scheme !== "file") return undefined;

  const path = url.replace(/^file:/i, "");
  const memory = path === ":memory:" || path.startsWith(":memory:?");
  if (memory || isAbsolute(path)) return undefined;

  const root = workspaceRoot(process.cwd());
  const file = resolve(root, path);
  const inside = relative(root, file);
  if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside))
    throw new Error(
      `DATABASE_URL points outside the repository: ${url} resolves to ${file}. Relative SQLite paths resolve against the repository root, for example file:./local.db.`,
    );

  mkdirSync(dirname(file), { recursive: true });
  return file;
}

function workspaceRoot(directory: string): string {
  if (workspaceMarkers.some((marker) => existsSync(join(directory, marker))))
    return directory;

  const parent = dirname(directory);
  if (parent === directory)
    throw new Error(
      `DATABASE_URL is a relative path, but no repository root was found above ${process.cwd()}. Use an absolute path such as file:/srv/app.db.`,
    );

  return workspaceRoot(parent);
}
