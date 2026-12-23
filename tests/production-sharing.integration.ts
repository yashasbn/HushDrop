import { createHmac, randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as create } from "../src/app/api/secrets/route";
import { POST as claim } from "../src/app/api/secrets/[id]/claim/route";
import { POST as revoke } from "../src/app/api/secrets/[id]/revoke/route";
import { closeDatabase } from "../src/db/client";
import { encryptSecret } from "../src/lib/crypto";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required for database integration tests");
const db = postgres(url);
const origin = "https://example.test";
const secret = randomBytes(32);
const ids: string[] = [];
const buckets: string[] = [];

function bucket(action: string, ip: string) {
  const name = `vercel-client:${action}:${createHmac("sha256", secret).update(ip).digest("base64url")}`;
  if (!buckets.includes(name)) buckets.push(name);
  return name;
}

function request(path: string, body?: string, ip = "192.0.2.1", requestOrigin = origin) {
  return new Request(`${origin}${path}`, {
    method: "POST",
    headers: {
      origin: requestOrigin,
      "x-vercel-forwarded-for": ip,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body,
  });
}

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("production sharing gate and limiter", () => {
  beforeAll(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_TARGET_ENV", "production");
    vi.stubEnv("HUSHDROP_PUBLIC_ORIGIN", origin);
    vi.stubEnv("HUSHDROP_PRODUCTION_SHARING", "true");
    vi.stubEnv("RATE_LIMIT_SECRET", secret.toString("base64url"));
  });

  afterAll(async () => {
    if (ids.length) await db`DELETE FROM secrets WHERE id IN ${db(ids)}`;
    if (buckets.length) await db`DELETE FROM rate_limits WHERE name IN ${db(buckets)}`;
    await db.end();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  it("keeps all mutations disabled by default and rejects unsafe configuration", async () => {
    const encrypted = await encryptSecret("fake", 600);
    const id = "A".repeat(22);
    const attempts = [
      () => create(request("/api/secrets", JSON.stringify(encrypted.payload))),
      () => claim(request(`/api/secrets/${id}/claim`), context(id)),
      () => revoke(request(`/api/secrets/${id}/revoke`, JSON.stringify({ revokeToken: encrypted.revokeToken })), context(id)),
    ];
    for (const [name, invalid, valid] of [
      ["HUSHDROP_PRODUCTION_SHARING", "", "true"],
      ["VERCEL_ENV", "preview", "production"],
      ["VERCEL_TARGET_ENV", "staging", "production"],
      ["HUSHDROP_PUBLIC_ORIGIN", "http://example.test", origin],
      ["RATE_LIMIT_SECRET", "invalid", secret.toString("base64url")],
      ["DATABASE_URL", "", url],
    ] as const) {
      vi.stubEnv(name, invalid);
      try {
        for (const attempt of attempts) {
          const response = await attempt();
          expect(response.status).toBe(503);
          expect(response.headers.get("cache-control")).toBe("no-store");
        }
      } finally {
        vi.stubEnv(name, valid);
      }
    }
    const response = await attempts[0]();
    expect(response.status).toBe(201);
    ids.push((await response.json()).id);
    bucket("create", "192.0.2.1");
  });

  it("isolates clients, limits each action, and preserves a drop when rejected", async () => {
    const encrypted = await encryptSecret("fake", 600);
    const payload = JSON.stringify(encrypted.payload);
    const ip = "192.0.2.10";
    const other = "192.0.2.11";
    const createName = bucket("create", ip);
    bucket("create", other);
    const first = await create(request("/api/secrets", payload, ip));
    expect(first.status).toBe(201);
    const { id } = await first.json();
    ids.push(id);
    await db`UPDATE rate_limits SET requests = 30, window_started = clock_timestamp() + interval '1 minute'
      WHERE name = ${createName}`;
    expect((await create(request("/api/secrets", payload, ip))).status).toBe(429);
    const second = await create(request("/api/secrets", payload, other));
    expect(second.status).toBe(201);
    const secondId = (await second.json()).id;
    ids.push(secondId);

    const claimName = bucket("claim", ip);
    const missing = "A".repeat(22);
    expect((await claim(request(`/api/secrets/${missing}/claim`, undefined, ip), context(missing))).status).toBe(404);
    await db`UPDATE rate_limits SET requests = 200, window_started = clock_timestamp() + interval '1 minute'
      WHERE name = ${claimName}`;
    expect((await claim(request(`/api/secrets/${id}/claim`, undefined, ip), context(id))).status).toBe(429);
    const [active] = await db`SELECT status FROM secrets WHERE id = ${id}`;
    expect(active.status).toBe("active");
    bucket("claim", other);
    expect((await claim(request(`/api/secrets/${id}/claim`, undefined, other), context(id))).status).toBe(200);

    const revokeName = bucket("revoke", ip);
    const tokenBody = JSON.stringify({ revokeToken: encrypted.revokeToken });
    expect((await revoke(request(`/api/secrets/${missing}/revoke`, tokenBody, ip), context(missing))).status).toBe(404);
    await db`UPDATE rate_limits SET requests = 200, window_started = clock_timestamp() + interval '1 minute'
      WHERE name = ${revokeName}`;
    expect((await revoke(request(`/api/secrets/${secondId}/revoke`, tokenBody, ip), context(secondId))).status).toBe(429);
    bucket("revoke", other);
    expect((await revoke(request(`/api/secrets/${secondId}/revoke`, tokenBody, other), context(secondId))).status).toBe(204);
  });

  it("fails closed on untrusted identity and cross-origin requests", async () => {
    const encrypted = await encryptSecret("fake", 600);
    const payload = JSON.stringify(encrypted.payload);
    bucket("create", "192.0.2.13");
    const created = await create(request("/api/secrets", payload, "192.0.2.13"));
    expect(created.status).toBe(201);
    const { id } = await created.json();
    ids.push(id);
    const tokenBody = JSON.stringify({ revokeToken: encrypted.revokeToken });
    for (const [ip, requestOrigin, expected] of [
      ["", origin, 503],
      ["192.0.2.12", "https://other.example", 403],
    ] as const) {
      expect((await create(request("/api/secrets", payload, ip, requestOrigin))).status).toBe(expected);
      expect((await claim(request(`/api/secrets/${id}/claim`, undefined, ip, requestOrigin), context(id))).status).toBe(expected);
      expect((await revoke(request(`/api/secrets/${id}/revoke`, tokenBody, ip, requestOrigin), context(id))).status).toBe(expected);
    }
    const spoofed = new Request(`${origin}/api/secrets/${id}/claim`, {
      method: "POST",
      headers: { origin, "x-forwarded-for": "192.0.2.12" },
    });
    expect((await claim(spoofed, context(id))).status).toBe(503);
    const [active] = await db`SELECT status, ciphertext FROM secrets WHERE id = ${id}`;
    expect(active.status).toBe("active");
    expect(active.ciphertext).not.toBeNull();
  });

  it("fails all mutations closed when the database is unavailable", async () => {
    const encrypted = await encryptSecret("fake", 600);
    const id = "A".repeat(22);
    await closeDatabase();
    vi.stubEnv("DATABASE_URL", "postgresql://localhost:1/unavailable");
    try {
      expect((await create(request("/api/secrets", JSON.stringify(encrypted.payload)))).status).toBe(503);
      expect((await claim(request(`/api/secrets/${id}/claim`), context(id))).status).toBe(503);
      expect((await revoke(request(`/api/secrets/${id}/revoke`, JSON.stringify({ revokeToken: encrypted.revokeToken })), context(id))).status).toBe(503);
    } finally {
      await closeDatabase();
      vi.stubEnv("DATABASE_URL", url);
    }
  });
});
