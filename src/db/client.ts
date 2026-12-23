import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { databaseOptions } from "./connection";

let client: ReturnType<typeof postgres> | undefined;

export function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured");
  client ??= postgres(url, databaseOptions(url));
  return drizzle(client);
}

export async function closeDatabase() {
  await client?.end();
  client = undefined;
}
