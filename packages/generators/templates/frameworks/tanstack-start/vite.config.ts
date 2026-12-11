import "./env";

// __TAILWIND_IMPORT__
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const config = defineConfig({
  // __DEV_SERVER_CORS__
  resolve: { tsconfigPaths: true },
  plugins: [/* __TAILWIND_PLUGIN__ */ tanstackStart(), viteReact()],
});

export default config;
