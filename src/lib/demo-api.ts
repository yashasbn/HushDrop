import { consumeRateLimit } from "./rate-limit";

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

export function demoAvailable() {
  return demoEnabled() && !!localOrigin() && !!process.env.DATABASE_URL;
}

export function checkDemoRequest(request: Request): Response | null {
  if (!demoEnabled()) return reply("Demo API is disabled", 503);
  const origin = localOrigin();
  if (!origin || request.headers.get("origin") !== origin) return reply("Request not allowed", 403);
  return null;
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

export async function consumeDemoLimit(name: "create" | "claim" | "revoke", limit: number) {
  return consumeRateLimit(name, limit);
}
