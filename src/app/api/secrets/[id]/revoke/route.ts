import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { database } from "../../../../../db/client";
import { secrets } from "../../../../../db/schema";
import { checkSharingRequest, consumeSharingLimit, decode, isJson, noStore, readBody, reply } from "../../../../../lib/demo-api";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = checkSharingRequest(request);
  if ("response" in access) return access.response;
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) return reply("Secret unavailable", 404);
  if (!isJson(request)) return reply("Invalid request", 400);
  let token: Buffer | null;
  try {
    const body = await readBody(request, 1024);
    if (body === null) return reply("Request too large", 413);
    const data: unknown = JSON.parse(body);
    if (typeof data !== "object" || data === null || Array.isArray(data) ||
        Object.keys(data).length !== 1 || !Object.hasOwn(data, "revokeToken")) {
      return reply("Invalid request", 400);
    }
    token = decode((data as Record<string, unknown>).revokeToken, 32, 32);
  } catch {
    return reply("Invalid request", 400);
  }
  if (!token) return reply("Invalid request", 400);
  const verifier = createHash("sha256").update(token).digest();

  try {
    if (!await consumeSharingLimit(access.mode, request, "revoke", 200)) return reply("Please try again later", 429);
    const revoked = await database().transaction(async (tx) => {
      const [row] = await tx.select({ id: secrets.id }).from(secrets).where(eq(secrets.id, id)).for("update");
      if (!row) return false;
      const updated = await tx.update(secrets).set({
        status: "revoked",
        ciphertext: null,
        iv: null,
        revokedAt: sql`clock_timestamp()`,
      }).where(and(
        eq(secrets.id, id),
        eq(secrets.status, "active"),
        eq(secrets.revokeVerifier, verifier),
        sql`${secrets.expiresAt} > clock_timestamp()`,
      )).returning({ id: secrets.id });
      return updated.length > 0;
    });
    if (!revoked) return reply("Secret unavailable", 404);
    return new Response(null, { status: 204, headers: noStore });
  } catch {
    console.error("Secret revocation failed");
    return reply("Service unavailable", 503);
  }
}
