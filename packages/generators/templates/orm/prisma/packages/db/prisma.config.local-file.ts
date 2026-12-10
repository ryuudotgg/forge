import { defineConfig } from "prisma/config";
import { sqliteFile } from "./sqlite";

const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  ...(url ? { datasource: { url: sqliteFile(url) } } : {}),
});
