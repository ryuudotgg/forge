import { readFileSync } from "node:fs";
import { readReference } from "../src/reference";

const input = process.env.FORGE_DOCS_INPUT;
if (!input)
	throw new Error("Missing CLI Reference: run the docs build script.");

export const reference = readReference(readFileSync(input, "utf8"));
