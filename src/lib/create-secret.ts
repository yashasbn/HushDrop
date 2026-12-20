import { encryptSecret, type SecretTtl } from "./crypto";

export async function createSecret(plaintext: string, ttlSeconds: SecretTtl) {
  const { payload, key, revokeToken } = await encryptSecret(plaintext, ttlSeconds);
  const response = await fetch("/api/secrets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("Unable to create the demo secret");

  const result: unknown = await response.json();
  if (
    typeof result !== "object" || result === null ||
    !("id" in result) || typeof result.id !== "string" ||
    !/^[A-Za-z0-9_-]{22}$/.test(result.id) ||
    !("expiresAt" in result) || typeof result.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(result.expiresAt))
  ) {
    throw new Error("Invalid response from the server");
  }
  const shareUrl = new URL(`/s/${result.id}`, window.location.origin);
  shareUrl.hash = `k=${key}`;
  return { id: result.id, shareUrl: shareUrl.toString(), revokeToken, expiresAt: result.expiresAt };
}
