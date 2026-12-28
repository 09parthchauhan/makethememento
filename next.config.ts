import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import type { NextConfig } from "next";

import { productImageRemotePatterns } from "./src/lib/product-image-remote-patterns";
import { getSecurityHeaders } from "./src/lib/security-headers";

const nextConfig = (phase: string): NextConfig => {
  // Next's config phase is authoritative; do not trust a shell-provided phase
  // when deciding whether development-only behavior is available.
  process.env.NEXT_PHASE = phase;
  return {
    poweredByHeader: false,
    reactStrictMode: true,
    agentRules: false,
    experimental: {
      agentUpgrade: false,
    },
    images: {
      remotePatterns: productImageRemotePatterns(process.env.STORAGE_URL),
    },
    async headers() {
      return [
        {
          source: "/:path*",
          headers: getSecurityHeaders(phase === PHASE_DEVELOPMENT_SERVER),
        },
      ];
    },
  };
};

export default nextConfig;
