import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  reactStrictMode: false,
  transpilePackages: ["@finos/domain", "@finos/contracts", "@finos/database"],
  // pdfkit (and its fontkit engine) must run unbundled — Turbopack's
  // bundling of the native font parser breaks TTF embedding.
  serverExternalPackages: ["pdfkit", "fontkit", "linebreak", "png-js", "pg"],
};

export default nextConfig;
