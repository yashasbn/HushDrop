import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3316";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.smoke.ts",
  use: { baseURL },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3316",
    url: baseURL,
    env: {
      HUSHDROP_DEMO_CREATE: "true",
      HUSHDROP_PUBLIC_ORIGIN: baseURL,
      HUSHDROP_PRODUCTION_SHARING: "",
      DATABASE_URL: "postgresql://127.0.0.1:1/unused",
      RATE_LIMIT_SECRET: "",
      CRON_SECRET: "",
    },
    reuseExistingServer: false,
  },
});
