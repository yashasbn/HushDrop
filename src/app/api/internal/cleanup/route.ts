import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { database } from "../../../../db/client";
import { noStore, reply } from "../../../../lib/demo-api";
import { clientLimitPrefix } from "../../../../lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function HEAD() {
  return new Response(null, { status: 405, headers: { ...noStore, Allow: "GET" } });
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !/^[\x21-\x7e]{32,256}$/.test(secret)) {
    console.error("Cleanup is unavailable: CRON_SECRET is not configured correctly");
    return reply("Service unavailable", 503);
  }
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const supplied = Buffer.from(request.headers.get("authorization") ?? "", "utf8");
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return reply("Unauthorized", 401);
  }

  try {
    await database().transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE secrets
        SET status = 'expired', ciphertext = NULL, iv = NULL
        WHERE status = 'active' AND expires_at <= clock_timestamp()
      `);
      await tx.execute(sql`
        DELETE FROM secrets
        WHERE (status = 'consumed' AND claimed_at <= clock_timestamp() - interval '7 days')
           OR (status = 'revoked' AND revoked_at <= clock_timestamp() - interval '7 days')
           OR (status = 'expired' AND expires_at <= clock_timestamp() - interval '7 days')
      `);
      await tx.execute(sql`
        DELETE FROM rate_limits
        WHERE name LIKE ${`${clientLimitPrefix}%`}
          AND window_started <= clock_timestamp() - interval '1 day'
      `);
    });
    return new Response(null, { status: 204, headers: noStore });
  } catch {
    console.error("Secret cleanup failed");
    return reply("Service unavailable", 503);
  }
}
