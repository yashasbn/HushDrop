import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { sql } from "drizzle-orm";
import { database } from "../db/client";

type Action = "create" | "claim" | "revoke";

export const clientLimitPrefix = "vercel-client:";
const clientLimits: Record<Action, number> = { create: 30, claim: 200, revoke: 200 };

export function vercelProductionRuntime() {
  return process.env.NODE_ENV === "production" && process.env.VERCEL === "1" &&
    process.env.VERCEL_ENV === "production" && process.env.VERCEL_TARGET_ENV === "production";
}

export function rateLimitSecret() {
  const encoded = process.env.RATE_LIMIT_SECRET;
  if (!encoded || !/^[A-Za-z0-9_-]{43}$/.test(encoded)) return null;
  const secret = Buffer.from(encoded, "base64url");
  return secret.length === 32 && secret.toString("base64url") === encoded ? secret : null;
}

export async function consumeRateLimit(name: string, limit: number) {
  const permitted = await database().execute(sql`
    INSERT INTO rate_limits (name, window_started, requests)
    VALUES (${name}, date_trunc('minute', clock_timestamp()), 1)
    ON CONFLICT (name) DO UPDATE SET
      window_started = GREATEST(rate_limits.window_started, EXCLUDED.window_started),
      requests = CASE WHEN EXCLUDED.window_started > rate_limits.window_started
        THEN 1 ELSE rate_limits.requests + 1 END
    WHERE EXCLUDED.window_started > rate_limits.window_started
      OR rate_limits.requests < ${limit}
    RETURNING name
  `);
  return permitted.length > 0;
}

function canonicalIp(ip: string | null): string {
  if (!ip || ip.includes("%") || !isIP(ip)) throw new Error("Trusted client address unavailable");
  if (isIP(ip) === 4) return ip;

  const normalized = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (!mapped) return normalized;
  const high = parseInt(mapped[1], 16);
  const low = parseInt(mapped[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

export async function consumeVercelClientLimit(request: Request, action: Action) {
  if (!vercelProductionRuntime()) {
    throw new Error("Vercel client limiter requires a Vercel production runtime");
  }
  const secret = rateLimitSecret();
  if (!secret) {
    throw new Error("Rate limiter is not configured correctly");
  }
  const ip = canonicalIp(request.headers.get("x-vercel-forwarded-for"));
  const client = createHmac("sha256", secret).update(ip).digest("base64url");
  return consumeRateLimit(`${clientLimitPrefix}${action}:${client}`, clientLimits[action]);
}
