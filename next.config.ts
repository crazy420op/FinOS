import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    }];
  },
  /* config options here */
  reactStrictMode: false,
  transpilePackages: ["@finos/domain", "@finos/contracts", "@finos/database"],
  // pdfkit (and its fontkit engine) must run unbundled — Turbopack's
  // bundling of the native font parser breaks TTF embedding.
  serverExternalPackages: ["pdfkit", "fontkit", "linebreak", "png-js", "pg"],
};

export default nextConfig;
