import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3315";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for browser tests");

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  use: { baseURL },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3315",
    url: baseURL,
    env: { HUSHDROP_DEMO_CREATE: "true", HUSHDROP_PUBLIC_ORIGIN: baseURL },
    reuseExistingServer: false,
  },
});
