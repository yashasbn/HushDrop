import { createHmac, randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../src/db/client";
import { clientLimitPrefix, consumeVercelClientLimit } from "../src/lib/rate-limit";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required for database integration tests");
const db = postgres(url);
const secret = randomBytes(32);
const names: string[] = [];

function request(ip?: string, extraHeaders?: Record<string, string>) {
  const headers = new Headers(extraHeaders);
  if (ip !== undefined) headers.set("x-vercel-forwarded-for", ip);
  return new Request("https://example.test/api/secrets", { headers });
}

function bucket(action: string, canonicalIp: string) {
  const digest = createHmac("sha256", secret).update(canonicalIp).digest("base64url");
  const name = `${clientLimitPrefix}${action}:${digest}`;
  if (!names.includes(name)) names.push(name);
  return name;
}

describe("Vercel per-client limiter foundation", () => {
  beforeAll(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_TARGET_ENV", "production");
    vi.stubEnv("RATE_LIMIT_SECRET", secret.toString("base64url"));
  });

  afterAll(async () => {
    if (names.length) await db`DELETE FROM rate_limits WHERE name IN ${db(names)}`;
    await db.end();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  it("isolates five clients and atomically enforces each action's limit", async () => {
    const ips = ["192.0.2.1", "192.0.2.2", "192.0.2.3", "192.0.2.4", "192.0.2.5"];
    for (const ip of ips) bucket("create", ip);
    bucket("claim", ips[0]);
    expect(await Promise.all(ips.map((ip) => consumeVercelClientLimit(request(ip), "create"))))
      .toEqual([true, true, true, true, true]);
    await db`UPDATE rate_limits SET requests = 29, window_started = clock_timestamp() + interval '1 minute'
      WHERE name = ${bucket("create", ips[0])}`;
    vi.resetModules();
    const secondLimiter = await import("../src/lib/rate-limit");
    const secondDatabase = await import("../src/db/client");
    try {
      const results = await Promise.all([
        consumeVercelClientLimit(request(ips[0]), "create"),
        secondLimiter.consumeVercelClientLimit(request(ips[0]), "create"),
      ]);
      expect(results.sort()).toEqual([false, true]);
    } finally {
      await secondDatabase.closeDatabase();
    }
    expect(await consumeVercelClientLimit(request(ips[1]), "create")).toBe(true);
    expect(await consumeVercelClientLimit(request(ips[0]), "claim")).toBe(true);
    const rows = await db`SELECT name, requests FROM rate_limits WHERE name IN ${db(names)}`;
    expect(rows.find((row) => row.name === bucket("create", ips[0]))?.requests).toBe(30);
    expect(rows.every((row) => !ips.some((ip) => row.name.includes(ip)))).toBe(true);
    await db`UPDATE rate_limits SET window_started = clock_timestamp() - interval '1 minute'
      WHERE name = ${bucket("create", ips[0])}`;
    expect(await consumeVercelClientLimit(request(ips[0]), "create")).toBe(true);
  });

  it("normalizes IPv6 representations and IPv4-mapped addresses", async () => {
    bucket("revoke", "2001:db8::1");
    bucket("revoke", "192.0.2.10");
    expect(await consumeVercelClientLimit(request("2001:0db8:0:0:0:0:0:1"), "revoke")).toBe(true);
    expect(await consumeVercelClientLimit(request("2001:db8::1"), "revoke")).toBe(true);
    expect(await consumeVercelClientLimit(request("::ffff:192.0.2.10"), "revoke")).toBe(true);
    expect(await consumeVercelClientLimit(request("192.0.2.10"), "revoke")).toBe(true);
    const rows = await db`SELECT name, requests FROM rate_limits WHERE name IN ${db(names)}`;
    expect(rows.find((row) => row.name === bucket("revoke", "2001:db8::1"))?.requests).toBe(2);
    expect(rows.find((row) => row.name === bucket("revoke", "192.0.2.10"))?.requests).toBe(2);
  });

  it.each(["claim", "revoke"] as const)("enforces the 200-request %s limit", async (action) => {
    const ip = "192.0.2.20";
    const name = bucket(action, ip);
    expect(await consumeVercelClientLimit(request(ip), action)).toBe(true);
    await db`UPDATE rate_limits SET requests = 199, window_started = clock_timestamp() + interval '1 minute'
      WHERE name = ${name}`;
    const results = await Promise.all([
      consumeVercelClientLimit(request(ip), action),
      consumeVercelClientLimit(request(ip), action),
    ]);
    expect(results.sort()).toEqual([false, true]);
    const [row] = await db`SELECT requests FROM rate_limits WHERE name = ${name}`;
    expect(row.requests).toBe(200);
  });

  it.each(["preview", "development", "", undefined] as const)(
    "rejects Vercel environment %s before touching the database",
    async (environment) => {
      vi.stubEnv("VERCEL_ENV", environment);
      vi.stubEnv("DATABASE_URL", "");
      try {
        for (const action of ["create", "claim", "revoke"] as const) {
          await expect(consumeVercelClientLimit(request("192.0.2.1"), action))
            .rejects.toThrow("Vercel client limiter requires a Vercel production runtime");
        }
      } finally {
        vi.stubEnv("VERCEL_ENV", "production");
        vi.stubEnv("DATABASE_URL", url);
      }
    },
  );

  it.each(["preview", "staging", "", undefined] as const)(
    "rejects Vercel target environment %s before touching the database",
    async (environment) => {
      vi.stubEnv("VERCEL_TARGET_ENV", environment);
      vi.stubEnv("DATABASE_URL", "");
      try {
        for (const action of ["create", "claim", "revoke"] as const) {
          await expect(consumeVercelClientLimit(request("192.0.2.1"), action))
            .rejects.toThrow("Vercel client limiter requires a Vercel production runtime");
        }
      } finally {
        vi.stubEnv("VERCEL_TARGET_ENV", "production");
        vi.stubEnv("DATABASE_URL", url);
      }
    },
  );

  it("rejects untrusted environments, missing configuration, and invalid addresses", async () => {
    for (const ip of [undefined, "", "192.0.2.1, 192.0.2.2", "not-an-ip", "fe80::1%eth0"]) {
      await expect(consumeVercelClientLimit(request(ip, { "x-forwarded-for": "192.0.2.1" }), "create"))
        .rejects.toThrow("Trusted client address unavailable");
    }
    vi.stubEnv("RATE_LIMIT_SECRET", "invalid");
    await expect(consumeVercelClientLimit(request("192.0.2.1"), "create"))
      .rejects.toThrow("Rate limiter is not configured correctly");
    vi.stubEnv("RATE_LIMIT_SECRET", secret.toString("base64url"));
    vi.stubEnv("VERCEL", "");
    await expect(consumeVercelClientLimit(request("192.0.2.1"), "create"))
      .rejects.toThrow("Vercel client limiter requires a Vercel production runtime");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("NODE_ENV", "development");
    await expect(consumeVercelClientLimit(request("192.0.2.1"), "create"))
      .rejects.toThrow("Vercel client limiter requires a Vercel production runtime");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
    await expect(consumeVercelClientLimit(request("192.0.2.1"), "create"))
      .rejects.toThrow("DATABASE_URL is not configured");
    vi.stubEnv("DATABASE_URL", url);
  });
});
