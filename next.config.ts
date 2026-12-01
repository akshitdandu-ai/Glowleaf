import type { NextConfig } from "next";

const cors = [
  { key: "Access-Control-Allow-Origin", value: "*" },
  { key: "Access-Control-Allow-Methods", value: "GET,POST,PUT,PATCH,DELETE,OPTIONS" },
  { key: "Access-Control-Allow-Headers", value: "Content-Type, Authorization, X-Requested-With" },
];

const nextConfig: NextConfig = {
  // Migration SQL is read from disk at runtime, so make sure it ships with the serverless functions.
  outputFileTracingIncludes: { "/api/**/*": ["./drizzle/**/*"], "/": ["./drizzle/**/*"] },
  serverExternalPackages: ["exceljs", "postgres", "@electric-sql/pglite"],
  async headers() {
    return [{ source: "/api/:path*", headers: cors }];
  },
};

export default nextConfig;
