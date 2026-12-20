import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { database } from "../../../db/client";
import { secrets } from "../../../db/schema";
import { MAX_PLAINTEXT_BYTES, SECRET_TTLS } from "../../../lib/crypto";

export const runtime = "nodejs";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_CREATES_PER_MINUTE = 30;
const headers = { "Cache-Control": "no-store" };

function reply(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

function configuredLocalOrigin(): string | null {
  const value = process.env.HUSHDROP_PUBLIC_ORIGIN;
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.origin !== value || !["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function readBody(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
}

function decode(value: unknown, min: number, max: number): Buffer | null {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length < min || bytes.length > max || bytes.toString("base64url") !== value) return null;
  return bytes;
}

function parsePayload(value: unknown) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (
    Object.keys(data).length !== 5 ||
    !["ciphertext", "iv", "version", "ttlSeconds", "revokeVerifier"].every((key) => Object.hasOwn(data, key)) ||
    data.version !== 1
  ) return null;
  const ttlSeconds = SECRET_TTLS.find((ttl) => ttl === data.ttlSeconds);
  if (ttlSeconds === undefined) return null;
  const ciphertext = decode(data.ciphertext, 16, MAX_PLAINTEXT_BYTES + 16);
  const iv = decode(data.iv, 12, 12);
  const revokeVerifier = decode(data.revokeVerifier, 32, 32);
  if (!ciphertext || !iv || !revokeVerifier) return null;
  return { ciphertext, iv, revokeVerifier, ttlSeconds };
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production" || process.env.HUSHDROP_DEMO_CREATE !== "true") {
    return reply("Demo creation is disabled", 503);
  }
  const origin = configuredLocalOrigin();
  if (!origin || request.headers.get("origin") !== origin) return reply("Request not allowed", 403);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return reply("Invalid request", 400);
  }
  const contentLength = request.headers.get("content-length");
  if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_BODY_BYTES)) {
    return reply("Request too large", 413);
  }
  let data: unknown;
  try {
    const body = await readBody(request);
    if (body === null) return reply("Request too large", 413);
    data = JSON.parse(body);
  } catch {
    return reply("Invalid request", 400);
  }
  const payload = parsePayload(data);
  if (!payload) return reply("Invalid request", 400);

  try {
    const db = database();
    const permitted = await db.execute(sql`
      INSERT INTO rate_limits (name, window_started, requests)
      VALUES ('create', date_trunc('minute', clock_timestamp()), 1)
      ON CONFLICT (name) DO UPDATE SET
        window_started = GREATEST(rate_limits.window_started, EXCLUDED.window_started),
        requests = CASE WHEN EXCLUDED.window_started > rate_limits.window_started
          THEN 1 ELSE rate_limits.requests + 1 END
      WHERE EXCLUDED.window_started > rate_limits.window_started
        OR rate_limits.requests < ${MAX_CREATES_PER_MINUTE}
      RETURNING name
    `);
    if (permitted.length === 0) return reply("Please try again later", 429);

    for (let attempt = 0; attempt < 3; attempt++) {
      const id = randomBytes(16).toString("base64url");
      const inserted = await db.insert(secrets).values({
        id,
        ciphertext: payload.ciphertext,
        iv: payload.iv,
        cryptoVersion: 1,
        expiresAt: sql`clock_timestamp() + make_interval(secs => ${payload.ttlSeconds})`,
        revokeVerifier: payload.revokeVerifier,
      }).onConflictDoNothing({ target: secrets.id }).returning({ id: secrets.id, expiresAt: secrets.expiresAt });
      if (inserted.length) return Response.json(inserted[0], { status: 201, headers });
    }
    console.error("Could not allocate a unique demo secret identifier");
  } catch {
    console.error("Demo secret creation failed");
  }
  return reply("Service unavailable", 503);
}
