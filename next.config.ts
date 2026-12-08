import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Keep the dev server from writing agent instruction files into the repository.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // A page seen in the last 30 seconds is shown again without asking the server. Saving anything
    // refreshes at once, and signing in or out starts over with a full page load.
    staleTimes: { dynamic: 30 },
  },
  turbopack: { root: import.meta.dirname },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      // Browsers must pick up a new push worker as soon as it is deployed.
      { source: "/firebase-messaging-sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default config;
