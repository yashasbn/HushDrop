import { consumeRateLimit, consumeVercelClientLimit, rateLimitSecret, vercelProductionRuntime } from "./rate-limit";

export const noStore = { "Cache-Control": "no-store" };

export function reply(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: noStore });
}

function demoEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.HUSHDROP_DEMO_CREATE === "true";
}

function localOrigin() {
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

function productionOrigin() {
  const value = process.env.HUSHDROP_PUBLIC_ORIGIN;
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.origin !== value || url.protocol !== "https:" ||
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function sharingMode(): "demo" | "production" | null {
  if (process.env.NODE_ENV !== "production") return demoAvailable() ? "demo" : null;
  return process.env.HUSHDROP_PRODUCTION_SHARING === "true" &&
    vercelProductionRuntime() && !!productionOrigin() &&
    !!process.env.DATABASE_URL && !!rateLimitSecret() ? "production" : null;
}

export function demoAvailable() {
  return demoEnabled() && !!localOrigin() && !!process.env.DATABASE_URL;
}

export function checkSharingRequest(request: Request):
  { mode: "demo" | "production" } | { response: Response } {
  if (process.env.NODE_ENV === "production") {
    if (sharingMode() !== "production") {
      if (process.env.HUSHDROP_PRODUCTION_SHARING === "true") console.error("Production sharing is not configured correctly");
      return { response: reply("Sharing is disabled or not configured", 503) };
    }
    if (request.headers.get("origin") !== productionOrigin()) return { response: reply("Request not allowed", 403) };
    return { mode: "production" };
  }
  if (!demoEnabled()) return { response: reply("Demo API is disabled", 503) };
  const origin = localOrigin();
  if (!origin || request.headers.get("origin") !== origin) return { response: reply("Request not allowed", 403) };
  return { mode: "demo" };
}

export function isJson(request: Request) {
  return request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() === "application/json";
}

export async function readBody(request: Request, maxBytes: number): Promise<string | null> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > maxBytes)) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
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

export function decode(value: unknown, min: number, max: number): Buffer | null {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length < min || bytes.length > max || bytes.toString("base64url") !== value) return null;
  return bytes;
}

export async function consumeSharingLimit(
  mode: "demo" | "production", request: Request, name: "create" | "claim" | "revoke", limit: number,
) {
  return mode === "production" ? consumeVercelClientLimit(request, name) : consumeRateLimit(name, limit);
}
