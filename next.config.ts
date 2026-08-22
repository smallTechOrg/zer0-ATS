import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Server-side only packages that should not be bundled for the client
  serverExternalPackages: ["pino", "pino-pretty", "pdf-parse", "mammoth"],
};

export default nextConfig;
