import type { NextConfig } from "next";

// Every page/route here is per-user and dynamic, so we deliberately run without
// Cache Components (classic dynamic rendering keeps auth/cookie handling simple).
const nextConfig: NextConfig = {
  poweredByHeader: false,
  devIndicators: { position: "bottom-right" }, // bottom-left covers the chat's voice controls
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // No other site may show our pages inside its own, where a click on "Allow access" could be tricked out of someone
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
        ],
      },
    ];
  },
};

export default nextConfig;
