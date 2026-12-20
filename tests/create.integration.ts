import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { POST } from "../src/app/api/secrets/route";
import { closeDatabase } from "../src/db/client";
import { decryptSecret, encryptSecret } from "../src/lib/crypto";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required for database integration tests");
const db = postgres(url);
const ids: string[] = [];

function request(body: string, origin = "http://localhost:3000") {
  return new Request("http://localhost:3000/api/secrets", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body,
  });
}

describe("demo creation API", () => {
  beforeAll(async () => {
    process.env.HUSHDROP_DEMO_CREATE = "true";
    process.env.HUSHDROP_PUBLIC_ORIGIN = "http://localhost:3000";
    await db`DELETE FROM rate_limits WHERE name = 'create'`;
  });

  afterAll(async () => {
    if (ids.length) await db`DELETE FROM secrets WHERE id IN ${db(ids)}`;
    await db`DELETE FROM rate_limits WHERE name = 'create'`;
    await db.end();
    await closeDatabase();
    delete process.env.HUSHDROP_DEMO_CREATE;
    delete process.env.HUSHDROP_PUBLIC_ORIGIN;
  });

  it("requires explicit demo opt-in and a matching local origin", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await POST(request("{}"))).status).toBe(503);
    vi.unstubAllEnvs();
    process.env.HUSHDROP_DEMO_CREATE = "false";
    expect((await POST(request("{}"))).status).toBe(503);
    process.env.HUSHDROP_DEMO_CREATE = "true";
    expect((await POST(request("{}", "http://evil.example"))).status).toBe(403);
    process.env.HUSHDROP_PUBLIC_ORIGIN = "https://example.com";
    expect((await POST(request("{}", "https://example.com"))).status).toBe(403);
    process.env.HUSHDROP_PUBLIC_ORIGIN = "http://localhost:3000";
  });

  it("rejects malformed, oversized, and unexpected payloads", async () => {
    const { payload } = await encryptSecret("demo", 600);
    for (const invalid of [
      { ...payload, ttlSeconds: 1 },
      { ...payload, iv: "AA" },
      { ...payload, version: 2 },
      { ...payload, plaintext: "not allowed" },
      { ...payload, ciphertext: `${payload.ciphertext}=` },
      { ...payload, ciphertext: Buffer.alloc(10257).toString("base64url") },
    ]) {
      expect((await POST(request(JSON.stringify(invalid)))).status).toBe(400);
    }
    expect((await POST(request("x".repeat(16 * 1024 + 1)))).status).toBe(413);
  });

  it("stores the encrypted payload and returns no key, token, or plaintext", async () => {
    const { payload, key, revokeToken } = await encryptSecret("fake-password-123", 600);
    const response = await POST(request(JSON.stringify(payload)));
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).not.toContain(key);
    expect(body).not.toContain(revokeToken);
    expect(body).not.toContain("fake-password-123");
    const result = JSON.parse(body);
    ids.push(result.id);
    expect(result.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const [stored] = await db`SELECT ciphertext, iv, revoke_verifier, crypto_version,
      extract(epoch from (expires_at - created_at)) AS ttl FROM secrets WHERE id = ${result.id}`;
    expect(stored.ciphertext.toString("base64url")).toBe(payload.ciphertext);
    expect(stored.iv.toString("base64url")).toBe(payload.iv);
    expect(stored.revoke_verifier.toString("base64url")).toBe(payload.revokeVerifier);
    expect(stored.crypto_version).toBe(1);
    expect(Number(stored.ttl)).toBeGreaterThan(599);
    expect(Number(stored.ttl)).toBeLessThan(610);
    expect(await decryptSecret(payload.ciphertext, payload.iv, key)).toBe("fake-password-123");
  });

  it("accepts the maximum 10 KiB plaintext payload", async () => {
    const { payload } = await encryptSecret("x".repeat(10240), 300);
    const response = await POST(request(JSON.stringify(payload)));
    expect(response.status).toBe(201);
    ids.push((await response.json()).id);
  });

  it("enforces the shared creation limit atomically", async () => {
    await db`UPDATE rate_limits SET window_started = now() + interval '1 day', requests = 29 WHERE name = 'create'`;
    const { payload } = await encryptSecret("demo", 300);
    const responses = await Promise.all([
      POST(request(JSON.stringify(payload))),
      POST(request(JSON.stringify(payload))),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 429]);
    const success = responses.find((response) => response.status === 201);
    if (!success) throw new Error("No successful request");
    ids.push((await success.json()).id);
  });
});
