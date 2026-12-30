import type { NextConfig } from "next";

const nodeExternals = [
  "pg",
  "pg-native",
  "pg-connection-string",
  "pg-pool",
  "pg-protocol",
  "pg-cloudflare",
  "@electric-sql/pglite",
];

const nextConfig: NextConfig = {
  devIndicators: false,
  serverExternalPackages: [
    "@electric-sql/pglite",
    "pg",
    "@meteora-ag/dynamic-bonding-curve-sdk",
    "@meteora-ag/cp-amm-sdk",
    "@solana/web3.js",
  ],
  webpack: (config, { isServer, nextRuntime, webpack }) => {
    // Next compiles instrumentation for Node and Edge. Route handlers already
    // keep pg/PGlite external; instrumentation needs the same Node treatment.
    if (isServer) {
      const current = config.externals;
      config.externals = [
        ...(Array.isArray(current) ? current : current ? [current] : []),
        (
          { request }: { request?: string },
          callback: (error?: Error | null, result?: string) => void,
        ) => {
          if (request && nodeExternals.some((name) => request === name || request.startsWith(`${name}/`))) {
            callback(undefined, `commonjs ${request}`);
            return;
          }
          callback();
        },
      ];
    }
    if (nextRuntime === "edge") {
      config.plugins.push(
        new webpack.IgnorePlugin({
          resourceRegExp: /(?:^@\/lib\/(?:secrets|db|treasury)$)|(?:^\.\/lib\/(?:secrets|db|treasury)$)/,
        }),
      );
      config.resolve.alias = {
        ...config.resolve.alias,
        crypto: false,
        "node:crypto": false,
      };
    }
    return config;
  },
};

export default nextConfig;
