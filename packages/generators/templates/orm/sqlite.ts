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
  __PATH_CHECK__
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
