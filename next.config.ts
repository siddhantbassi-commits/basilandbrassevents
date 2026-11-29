import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["exceljs", "imapflow", "mailparser", "nodemailer", "pg", "@electric-sql/pglite"],
};

export default config;
