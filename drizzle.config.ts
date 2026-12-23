import { defineConfig } from "drizzle-kit";
import { verifiedTlsUrl } from "./src/db/connection";

const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: url ? verifiedTlsUrl(url) : "" },
});
