import { and, eq, sql } from "drizzle-orm";
import { database } from "../../../../../db/client";
import { secrets } from "../../../../../db/schema";
import { checkSharingRequest, consumeSharingLimit, noStore, readBody, reply } from "../../../../../lib/demo-api";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = checkSharingRequest(request);
  if ("response" in access) return access.response;
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) return reply("Secret unavailable", 404);
  try {
    if (await readBody(request, 0) === null) return reply("Request too large", 413);
  } catch {
    return reply("Invalid request", 400);
  }

  try {
    if (!await consumeSharingLimit(access.mode, request, "claim", 200)) return reply("Please try again later", 429);
    const result = await database().transaction(async (tx) => {
      const [row] = await tx.select().from(secrets).where(eq(secrets.id, id)).for("update");
      if (!row) return null;
      const updated = await tx.update(secrets).set({
        status: "consumed",
        ciphertext: null,
        iv: null,
        claimedAt: sql`clock_timestamp()`,
      }).where(and(
        eq(secrets.id, id),
        eq(secrets.status, "active"),
        eq(secrets.cryptoVersion, 1),
        sql`${secrets.expiresAt} > clock_timestamp()`,
      )).returning({ id: secrets.id });
      if (!updated.length || !row.ciphertext || !row.iv) return null;
      return {
        ciphertext: row.ciphertext.toString("base64url"),
        iv: row.iv.toString("base64url"),
        version: row.cryptoVersion,
      };
    });
    if (!result) return reply("Secret unavailable", 404);
    return Response.json(result, { headers: noStore });
  } catch {
    console.error("Secret claim failed");
    return reply("Service unavailable", 503);
  }
}
