import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as claim } from "../src/app/api/secrets/[id]/claim/route";
import { POST as revoke } from "../src/app/api/secrets/[id]/revoke/route";
import { GET as cleanup, HEAD as cleanupHead } from "../src/app/api/internal/cleanup/route";
import { closeDatabase } from "../src/db/client";
import { decryptSecret, encryptSecret } from "../src/lib/crypto";
import { clientLimitPrefix } from "../src/lib/rate-limit";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required for database integration tests");
const db = postgres(url);
const ids: string[] = [];
const origin = "http://localhost:3000";

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

function claimRequest(id: string, requestOrigin = origin, body?: string) {
  return new Request(`${origin}/api/secrets/${id}/claim`, {
    method: "POST",
    headers: { origin: requestOrigin },
    body,
  });
}

function revokeRequest(id: string, token: string, requestOrigin = origin) {
  return new Request(`${origin}/api/secrets/${id}/revoke`, {
    method: "POST",
    headers: { origin: requestOrigin, "content-type": "application/json" },
    body: JSON.stringify({ revokeToken: token }),
  });
}

async function createDrop(expired = false) {
  const encrypted = await encryptSecret("fake message", 600);
  const id = randomBytes(16).toString("base64url");
  ids.push(id);
  await db`INSERT INTO secrets (id, ciphertext, iv, crypto_version, created_at, expires_at, revoke_verifier)
    VALUES (${id}, ${Buffer.from(encrypted.payload.ciphertext, "base64url")},
      ${Buffer.from(encrypted.payload.iv, "base64url")}, 1,
      clock_timestamp() - interval '20 minutes',
      ${expired ? db`clock_timestamp() - interval '10 minutes'` : db`clock_timestamp() + interval '10 minutes'`},
      ${Buffer.from(encrypted.payload.revokeVerifier, "base64url")})`;
  return { id, ...encrypted };
}

describe("demo claim and revocation API", () => {
  beforeAll(() => {
    process.env.HUSHDROP_DEMO_CREATE = "true";
    process.env.HUSHDROP_PUBLIC_ORIGIN = origin;
  });

  beforeEach(async () => {
    await db`DELETE FROM rate_limits WHERE name IN ('claim', 'revoke')`;
  });

  afterAll(async () => {
    if (ids.length) await db`DELETE FROM secrets WHERE id IN ${db(ids)}`;
    await db`DELETE FROM rate_limits WHERE name IN ('claim', 'revoke')`;
    await db.end();
    await closeDatabase();
    delete process.env.HUSHDROP_DEMO_CREATE;
    delete process.env.HUSHDROP_PUBLIC_ORIGIN;
  });

  it("enforces demo and origin restrictions without consuming the drop", async () => {
    const drop = await createDrop();
    vi.stubEnv("NODE_ENV", "production");
    expect((await claim(claimRequest(drop.id), context(drop.id))).status).toBe(503);
    expect((await revoke(revokeRequest(drop.id, drop.revokeToken), context(drop.id))).status).toBe(503);
    vi.unstubAllEnvs();
    process.env.HUSHDROP_DEMO_CREATE = "false";
    expect((await claim(claimRequest(drop.id), context(drop.id))).status).toBe(503);
    expect((await revoke(revokeRequest(drop.id, drop.revokeToken), context(drop.id))).status).toBe(503);
    process.env.HUSHDROP_DEMO_CREATE = "true";
    expect((await claim(claimRequest(drop.id, "http://evil.example"), context(drop.id))).status).toBe(403);
    expect((await revoke(revokeRequest(drop.id, drop.revokeToken, "http://evil.example"), context(drop.id))).status).toBe(403);
    expect((await claim(claimRequest(drop.id), context(drop.id))).status).toBe(200);
  });

  it("returns ciphertext once and clears it before responding", async () => {
    const drop = await createDrop();
    const response = await claim(claimRequest(drop.id), context(drop.id));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const payload = await response.json();
    expect(Object.keys(payload).sort()).toEqual(["ciphertext", "iv", "version"]);
    expect(payload.version).toBe(1);
    expect(await decryptSecret(payload.ciphertext, payload.iv, drop.key)).toBe("fake message");
    const [row] = await db`SELECT status, ciphertext, iv, claimed_at FROM secrets WHERE id = ${drop.id}`;
    expect(row).toMatchObject({ status: "consumed", ciphertext: null, iv: null });
    expect(row.claimed_at).toBeInstanceOf(Date);
    expect((await claim(claimRequest(drop.id), context(drop.id))).status).toBe(404);
  });

  it("allows exactly one of 100 simultaneous claims across separate server pools", async () => {
    const drop = await createDrop();
    vi.resetModules();
    const secondClaim = (await import("../src/app/api/secrets/[id]/claim/route")).POST;
    const secondDatabase = await import("../src/db/client");
    try {
      const responses = await Promise.all(Array.from({ length: 100 }, (_, i) =>
        (i % 2 ? claim : secondClaim)(claimRequest(drop.id), context(drop.id)),
      ));
      expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
      expect(responses.filter((response) => response.status === 404)).toHaveLength(99);
    } finally {
      await secondDatabase.closeDatabase();
    }
  });

  it("requires the original revocation capability and burns the payload", async () => {
    const drop = await createDrop();
    const other = await encryptSecret("other", 600);
    expect((await revoke(revokeRequest(drop.id, other.revokeToken), context(drop.id))).status).toBe(404);
    expect((await revoke(revokeRequest(drop.id, drop.payload.revokeVerifier), context(drop.id))).status).toBe(404);
    const response = await revoke(revokeRequest(drop.id, drop.revokeToken), context(drop.id));
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const [row] = await db`SELECT status, ciphertext, iv, revoked_at FROM secrets WHERE id = ${drop.id}`;
    expect(row).toMatchObject({ status: "revoked", ciphertext: null, iv: null });
    expect(row.revoked_at).toBeInstanceOf(Date);
    expect((await claim(claimRequest(drop.id), context(drop.id))).status).toBe(404);
    expect((await revoke(revokeRequest(drop.id, drop.revokeToken), context(drop.id))).status).toBe(404);
  });

  it("returns the same unavailable result for expired and missing drops", async () => {
    const drop = await createDrop(true);
    const missing = randomBytes(16).toString("base64url");
    const expired = await claim(claimRequest(drop.id), context(drop.id));
    const absent = await claim(claimRequest(missing), context(missing));
    expect(expired.status).toBe(404);
    expect(await expired.text()).toBe(await absent.text());
    expect((await revoke(revokeRequest(drop.id, drop.revokeToken), context(drop.id))).status).toBe(404);
  });

  it.each(["claim", "revoke"] as const)("checks expiry after %s waits for the row lock", async (operation) => {
    const drop = await createDrop();
    await db`UPDATE secrets SET expires_at = clock_timestamp() + interval '1 second' WHERE id = ${drop.id}`;
    let unlock!: () => void;
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => { locked = resolve; });
    const release = new Promise<void>((resolve) => { unlock = resolve; });
    const holder = db.begin(async (tx) => {
      await tx`SELECT id FROM secrets WHERE id = ${drop.id} FOR UPDATE`;
      locked();
      await release;
    });
    await ready;
    let finished = false;
    const request = operation === "claim"
      ? claim(claimRequest(drop.id), context(drop.id))
      : revoke(revokeRequest(drop.id, drop.revokeToken), context(drop.id));
    const pending = request.then((response) => {
      finished = true;
      return response;
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(finished).toBe(false);
    } finally {
      unlock();
      await holder;
    }
    expect((await pending).status).toBe(404);
  });

  it("does not consume an unsupported protocol version", async () => {
    const drop = await createDrop();
    await db`UPDATE secrets SET crypto_version = 2 WHERE id = ${drop.id}`;
    expect((await claim(claimRequest(drop.id), context(drop.id))).status).toBe(404);
    const [row] = await db`SELECT status FROM secrets WHERE id = ${drop.id}`;
    expect(row.status).toBe("active");
  });

  it("fails closed when the shared mutation limits are reached", async () => {
    const drop = await createDrop();
    await db`INSERT INTO rate_limits (name, window_started, requests)
      VALUES ('claim', clock_timestamp() + interval '1 day', 200),
        ('revoke', clock_timestamp() + interval '1 day', 200)`;
    expect((await claim(claimRequest(drop.id), context(drop.id))).status).toBe(429);
    expect((await revoke(revokeRequest(drop.id, drop.revokeToken), context(drop.id))).status).toBe(429);
    const [row] = await db`SELECT status FROM secrets WHERE id = ${drop.id}`;
    expect(row.status).toBe("active");
  });

  it("allows only claim or revoke to win their race", async () => {
    const drop = await createDrop();
    vi.resetModules();
    const secondRevoke = (await import("../src/app/api/secrets/[id]/revoke/route")).POST;
    const secondDatabase = await import("../src/db/client");
    try {
      const results = await Promise.all([
        claim(claimRequest(drop.id), context(drop.id)),
        secondRevoke(revokeRequest(drop.id, drop.revokeToken), context(drop.id)),
      ]);
      expect(results.map((response) => response.status).sort()).toEqual(
        results[0].status === 200 ? [200, 404] : [204, 404],
      );
    } finally {
      await secondDatabase.closeDatabase();
    }
  });

  it("rejects malformed or oversized requests without consuming a drop", async () => {
    const drop = await createDrop();
    expect((await claim(claimRequest(drop.id, origin, "x"), context(drop.id))).status).toBe(413);
    expect((await revoke(revokeRequest(drop.id, `${drop.revokeToken}=`), context(drop.id))).status).toBe(400);
    expect((await revoke(revokeRequest(drop.id, "x".repeat(1100)), context(drop.id))).status).toBe(413);
    expect((await claim(claimRequest("bad"), context("bad"))).status).toBe(404);
    expect((await claim(claimRequest(drop.id), context(drop.id))).status).toBe(200);
  });

  it("requires a configured cleanup secret and never runs cleanup on HEAD", async () => {
    const drop = await createDrop(true);
    const secret = randomBytes(32).toString("base64url");
    const request = (authorization?: string) => new Request("http://localhost:3000/api/internal/cleanup", {
      headers: authorization ? { authorization } : {},
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.stubEnv("CRON_SECRET", "");
      expect((await cleanup(request())).status).toBe(503);
      vi.stubEnv("CRON_SECRET", "too-short");
      expect((await cleanup(request("Bearer too-short"))).status).toBe(503);
      vi.stubEnv("CRON_SECRET", secret);
      const wrongSecret = randomBytes(32).toString("base64url");
      for (const authorization of [undefined, "Bearer wrong", `Basic ${secret}`, `Bearer ${wrongSecret}`]) {
        const response = await cleanup(request(authorization));
        expect(response.status).toBe(401);
        expect(response.headers.get("cache-control")).toBe("no-store");
      }
      const head = cleanupHead();
      expect(head.status).toBe(405);
      expect(head.headers.get("cache-control")).toBe("no-store");
      const [row] = await db`SELECT status, ciphertext FROM secrets WHERE id = ${drop.id}`;
      expect(row.status).toBe("active");
      expect(row.ciphertext).not.toBeNull();
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
    }
  });

  it("clears expired payloads and deletes only terminal metadata at least seven days old", async () => {
    const active = await createDrop();
    const expired = await createDrop(true);
    const boundaryExpired = await createDrop(true);
    const oldExpired = await createDrop(true);
    const oldConsumed = await createDrop();
    const oldRevoked = await createDrop();
    const recentConsumed = await createDrop();
    const recentRevoked = await createDrop();
    await db`UPDATE secrets SET created_at = clock_timestamp() - interval '10 days',
      expires_at = clock_timestamp() - interval '7 days 1 minute' WHERE id = ${oldExpired.id}`;
    await db`UPDATE secrets SET created_at = clock_timestamp() - interval '10 days',
      expires_at = clock_timestamp() - interval '7 days' + interval '1 minute' WHERE id = ${boundaryExpired.id}`;
    await db`UPDATE secrets SET status = 'consumed', ciphertext = NULL, iv = NULL,
      claimed_at = clock_timestamp() - interval '7 days 1 minute',
      created_at = clock_timestamp() - interval '10 days',
      expires_at = clock_timestamp() - interval '7 days' + interval '1 hour' WHERE id = ${oldConsumed.id}`;
    await db`UPDATE secrets SET status = 'revoked', ciphertext = NULL, iv = NULL,
      revoked_at = clock_timestamp() - interval '7 days 1 minute',
      created_at = clock_timestamp() - interval '10 days',
      expires_at = clock_timestamp() - interval '7 days' + interval '1 hour' WHERE id = ${oldRevoked.id}`;
    await db`UPDATE secrets SET status = 'consumed', ciphertext = NULL, iv = NULL,
      claimed_at = clock_timestamp() - interval '7 days' + interval '1 minute',
      created_at = clock_timestamp() - interval '10 days',
      expires_at = clock_timestamp() - interval '7 days' + interval '1 hour' WHERE id = ${recentConsumed.id}`;
    await db`UPDATE secrets SET status = 'revoked', ciphertext = NULL, iv = NULL,
      revoked_at = clock_timestamp() - interval '7 days' + interval '1 minute',
      created_at = clock_timestamp() - interval '10 days',
      expires_at = clock_timestamp() - interval '7 days' + interval '1 hour' WHERE id = ${recentRevoked.id}`;
    const secret = randomBytes(32).toString("base64url");
    const request = () => new Request("http://localhost:3000/api/internal/cleanup", {
      headers: { authorization: `Bearer ${secret}` },
    });
    try {
      vi.stubEnv("CRON_SECRET", secret);
      const response = await cleanup(request());
      expect(response.status).toBe(204);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const rows = await db`SELECT id, status, ciphertext, iv FROM secrets
        WHERE id IN ${db([active.id, expired.id, boundaryExpired.id, oldExpired.id, oldConsumed.id, oldRevoked.id, recentConsumed.id, recentRevoked.id])}`;
      expect(rows.find((row) => row.id === active.id)?.status).toBe("active");
      expect(rows.find((row) => row.id === expired.id)).toMatchObject({
        status: "expired", ciphertext: null, iv: null,
      });
      expect(rows.find((row) => row.id === oldExpired.id)).toBeUndefined();
      expect(rows.find((row) => row.id === boundaryExpired.id)).toMatchObject({
        status: "expired", ciphertext: null, iv: null,
      });
      expect(rows.find((row) => row.id === oldConsumed.id)).toBeUndefined();
      expect(rows.find((row) => row.id === oldRevoked.id)).toBeUndefined();
      expect(rows.find((row) => row.id === recentConsumed.id)?.status).toBe("consumed");
      expect(rows.find((row) => row.id === recentRevoked.id)?.status).toBe("revoked");
      expect((await claim(claimRequest(expired.id), context(expired.id))).status).toBe(404);
      expect((await cleanup(request())).status).toBe(204);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reports database failures instead of claiming cleanup succeeded", async () => {
    const secret = randomBytes(32).toString("base64url");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.stubEnv("CRON_SECRET", secret);
      vi.stubEnv("DATABASE_URL", "");
      const response = await cleanup(new Request("http://localhost:3000/api/internal/cleanup", {
        headers: { authorization: `Bearer ${secret}` },
      }));
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
    }
  });

  it("removes only stale per-client rate buckets during authorized cleanup", async () => {
    const suffix = randomBytes(16).toString("base64url");
    const old = `${clientLimitPrefix}create:${suffix}`;
    const recent = `${clientLimitPrefix}claim:${suffix}`;
    const legacy = `legacy:${suffix}`;
    const secret = randomBytes(32).toString("base64url");
    await db`INSERT INTO rate_limits (name, window_started, requests) VALUES
      (${old}, clock_timestamp() - interval '1 day 1 minute', 1),
      (${recent}, clock_timestamp() - interval '23 hours', 1),
      (${legacy}, clock_timestamp() - interval '2 days', 1)`;
    try {
      vi.stubEnv("CRON_SECRET", secret);
      const unauthorized = new Request("http://localhost:3000/api/internal/cleanup");
      expect((await cleanup(unauthorized)).status).toBe(401);
      expect(await db`SELECT name FROM rate_limits WHERE name = ${old}`).toHaveLength(1);
      const request = new Request("http://localhost:3000/api/internal/cleanup", {
        headers: { authorization: `Bearer ${secret}` },
      });
      expect((await cleanup(request)).status).toBe(204);
      const rows = await db`SELECT name FROM rate_limits WHERE name IN ${db([old, recent, legacy])}`;
      expect(rows.map((row) => row.name).sort()).toEqual([legacy, recent].sort());
      expect((await cleanup(request)).status).toBe(204);
    } finally {
      await db`DELETE FROM rate_limits WHERE name IN ${db([old, recent, legacy])}`;
      vi.unstubAllEnvs();
    }
  });
});
