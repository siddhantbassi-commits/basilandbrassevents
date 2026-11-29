import type { NextConfig } from "next";

const config: NextConfig = {
  // Parallel builds and dev servers (tests, several people working) each use their own output folder: NEXT_DIST_DIR=.next-x
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["exceljs", "imapflow", "mailparser", "nodemailer", "pg", "@electric-sql/pglite"],
};

export default config;
