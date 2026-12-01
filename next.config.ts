import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// Report-only baseline. Next.js renders inline framework scripts without a
// per-request nonce here, so 'unsafe-inline' is required for compatibility;
// 'report-sample' makes violations actionable. Promotion to an enforced
// script policy needs nonces via Proxy or hash-based SRI first (Modern Web
// Guidance, Phase 2/3). The enforced framing/plugin/base-uri policy below is
// unchanged.
const cspReportOnly = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'report-sample'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "report-uri /csp-reports",
  "report-to csp-endpoint",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
        { key: "Content-Security-Policy-Report-Only", value: cspReportOnly },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    }];
  },
  reactStrictMode: false,
  transpilePackages: ["@finos/domain", "@finos/contracts", "@finos/database"],
  // pdfkit (and its fontkit engine) must run unbundled — Turbopack's
  // bundling of the native font parser breaks TTF embedding.
  serverExternalPackages: ["pdfkit", "fontkit", "linebreak", "png-js", "pg"],
};

export default nextConfig;
