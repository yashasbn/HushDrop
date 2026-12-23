import { defineConfig } from "@playwright/test";

const deployedURL = process.env.HUSHDROP_SMOKE_URL || undefined;
if (deployedURL && (!URL.canParse(deployedURL) || new URL(deployedURL).protocol !== "https:" || new URL(deployedURL).origin !== deployedURL)) {
  throw new Error("HUSHDROP_SMOKE_URL must be an HTTPS origin, such as https://example.vercel.app");
}
const baseURL = deployedURL ?? "http://127.0.0.1:3316";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.smoke.ts",
  use: { baseURL },
  webServer: deployedURL ? undefined : {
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
