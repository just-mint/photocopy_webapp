import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg", "sharp", "heic-convert", "pdfjs-dist"],
};

export default nextConfig;
