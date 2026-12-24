import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { verifiedTlsUrl } from "./connection";

let client: ReturnType<typeof postgres> | undefined;

export function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured");
  client ??= postgres(verifiedTlsUrl(url), { max: 1, connect_timeout: 5, idle_timeout: 10 });
  return drizzle(client);
}

export async function closeDatabase() {
  await client?.end();
  client = undefined;
}
