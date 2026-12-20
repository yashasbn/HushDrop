import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required for database integration tests");
const db = postgres(url);
const ids: string[] = [];
const ciphertext = Buffer.alloc(16);
const verifier = Buffer.alloc(32);

function id() {
  const value = randomBytes(16).toString("base64url");
  ids.push(value);
  return value;
}

function insertActive(secretId: string, iv = Buffer.alloc(12)) {
  return db`INSERT INTO secrets (id, ciphertext, iv, crypto_version, expires_at, revoke_verifier)
    VALUES (${secretId}, ${ciphertext}, ${iv}, 1, now() + interval '10 minutes', ${verifier})`;
}

describe("secret schema", () => {
  afterAll(async () => {
    if (ids.length) await db`DELETE FROM secrets WHERE id IN ${db(ids)}`;
    await db.end();
  });

  it("accepts an active ciphertext and permits burning it into consumed state", async () => {
    const secretId = id();
    await insertActive(secretId);
    const rows = await db`UPDATE secrets SET status = 'consumed', ciphertext = NULL, iv = NULL, claimed_at = now()
      WHERE id = ${secretId} RETURNING status, ciphertext, iv`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "consumed", ciphertext: null, iv: null });
  });

  it("rejects malformed active payloads", async () => {
    await expect(insertActive(id(), Buffer.alloc(11))).rejects.toMatchObject({
      code: "23514",
      constraint_name: "secrets_lifecycle",
    });
  });

  it("rejects a consumed record retaining ciphertext", async () => {
    await expect(db`INSERT INTO secrets (id, ciphertext, iv, crypto_version, expires_at, revoke_verifier, status, claimed_at)
      VALUES (${id()}, ${ciphertext}, ${Buffer.alloc(12)}, 1, now() + interval '10 minutes', ${verifier}, 'consumed', now())`).rejects.toMatchObject({
      code: "23514",
      constraint_name: "secrets_lifecycle",
    });
  });

  it("allows identical payloads under distinct IDs but never reuses an existing ID", async () => {
    const first = id();
    await insertActive(first);
    await insertActive(id());
    await expect(insertActive(first)).rejects.toMatchObject({ code: "23505" });
  });
});
