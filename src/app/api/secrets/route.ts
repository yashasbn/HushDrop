import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { database } from "../../../db/client";
import { secrets } from "../../../db/schema";
import { MAX_PLAINTEXT_BYTES, SECRET_TTLS } from "../../../lib/crypto";
import { checkSharingRequest, consumeSharingLimit, decode, isJson, noStore, readBody, reply } from "../../../lib/demo-api";

export const runtime = "nodejs";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_CREATES_PER_MINUTE = 30;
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
  const access = checkSharingRequest(request);
  if ("response" in access) return access.response;
  if (!isJson(request)) return reply("Invalid request", 400);
  let data: unknown;
  try {
    const body = await readBody(request, MAX_BODY_BYTES);
    if (body === null) return reply("Request too large", 413);
    data = JSON.parse(body);
  } catch {
    return reply("Invalid request", 400);
  }
  const payload = parsePayload(data);
  if (!payload) return reply("Invalid request", 400);

  try {
    const db = database();
    if (!await consumeSharingLimit(access.mode, request, "create", MAX_CREATES_PER_MINUTE)) return reply("Please try again later", 429);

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
      if (inserted.length) return Response.json(inserted[0], { status: 201, headers: noStore });
    }
    console.error("Could not allocate a unique secret identifier");
  } catch {
    console.error("Secret creation failed");
  }
  return reply("Service unavailable", 503);
}
