import type { NextConfig } from "next";
import { join } from "node:path";

const config: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  // the repository root, where Bun installs
  turbopack: { root: join(import.meta.dirname, "../..") },
};

export default config;
