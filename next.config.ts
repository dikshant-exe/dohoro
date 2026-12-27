import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server that the desktop app can carry.
  output: "standalone",
  poweredByHeader: false,
  images: { unoptimized: true }, // no image library to ship
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        // The Content-Security-Policy is set per request in src/proxy.ts, because it carries a one-time number.
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    },
  ],
  // Just over the largest backup that restore accepts (LIMITS.packed). A smaller number cuts a good
  // backup short on the way in. Each route still applies its own limit.
  experimental: { proxyClientMaxBodySize: "201mb" },
  outputFileTracingIncludes: { "/*": ["./drizzle/**/*", "./node_modules/playwright-core/**/*"] },
  outputFileTracingExcludes: { "/*": ["./node_modules/sharp/**/*", "./node_modules/@img/**/*", "./data/**/*", "./tests/**/*", "./docs/**/*", "./electron/**/*", "./release/**/*", "./build/**/*"] },
};

export default nextConfig;
