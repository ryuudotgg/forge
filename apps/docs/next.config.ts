import { createMDX } from "fumadocs-mdx/next";
import type { NextConfig } from "next";

const config: NextConfig = {
	reactStrictMode: true,
	agentRules: false,
	experimental: { agentUpgrade: false },
	output: "export",
	trailingSlash: true,
	generateBuildId: () => process.env.FORGE_DOCS_VERSION ?? null,
};

export default createMDX()(config);
