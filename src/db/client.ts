import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

let client: ReturnType<typeof postgres> | undefined;

export function database() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  client ??= postgres(process.env.DATABASE_URL, { max: 1, connect_timeout: 5, idle_timeout: 10 });
  return drizzle(client);
}

export async function closeDatabase() {
  await client?.end();
  client = undefined;
}
