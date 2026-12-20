import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret, MAX_PLAINTEXT_BYTES } from "../src/lib/crypto";
import { createSecret } from "../src/lib/create-secret";

afterEach(() => vi.unstubAllGlobals());

describe("browser encryption", () => {
  it.each(["", "hello\nworld", "नमस्ते 🔒", "x".repeat(MAX_PLAINTEXT_BYTES)])(
    "round-trips an allowed UTF-8 message",
    async (message) => {
      const { payload, key } = await encryptSecret(message, 600);
      expect(await decryptSecret(payload.ciphertext, payload.iv, key)).toBe(message);
    },
  );

  it("uses the UTF-8 byte limit rather than the character count", async () => {
    await expect(encryptSecret("é".repeat(MAX_PLAINTEXT_BYTES / 2), 300)).resolves.toBeDefined();
    await expect(encryptSecret("é".repeat(MAX_PLAINTEXT_BYTES / 2 + 1), 300)).rejects.toThrow("10 KiB");
    await expect(encryptSecret("\ud800", 300)).rejects.toThrow("invalid Unicode");
  });

  it("uses fresh independent key, IV and revocation capability", async () => {
    const first = await encryptSecret("demo", 600);
    const second = await encryptSecret("demo", 600);
    expect(first.key).not.toBe(second.key);
    expect(first.payload.iv).not.toBe(second.payload.iv);
    expect(first.revokeToken).not.toBe(second.revokeToken);
    expect(first.key).not.toBe(first.revokeToken);
    const token = Uint8Array.from(
      atob(first.revokeToken.replaceAll("-", "+").replaceAll("_", "/")),
      (character) => character.charCodeAt(0),
    );
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", token));
    const verifier = btoa(String.fromCharCode(...digest)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    expect(first.payload.revokeVerifier).toBe(verifier);
    expect(JSON.stringify(first.payload)).not.toContain(first.key);
    expect(JSON.stringify(first.payload)).not.toContain(first.revokeToken);
    expect(JSON.stringify(first.payload)).not.toContain("demo");
  });

  it("rejects tampered ciphertext, altered IVs, and incorrect keys", async () => {
    const first = await encryptSecret("demo secret", 600);
    const second = await encryptSecret("different secret", 600);
    const tampered = `${first.payload.ciphertext[0] === "A" ? "B" : "A"}${first.payload.ciphertext.slice(1)}`;
    await expect(decryptSecret(tampered, first.payload.iv, first.key)).rejects.toThrow();
    await expect(decryptSecret(first.payload.ciphertext, second.payload.iv, first.key)).rejects.toThrow();
    await expect(decryptSecret(first.payload.ciphertext, first.payload.iv, second.key)).rejects.toThrow();
  });

  it("sends only encrypted data and assembles the sharing link locally", async () => {
    const request = vi.fn().mockResolvedValue(
      Response.json({ id: "ABCDEFGHIJKLMNOPQRSTUV", expiresAt: "2030-01-01T00:00:00.000Z" }, { status: 201 }),
    );
    vi.stubGlobal("fetch", request);
    vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });
    const result = await createSecret("fake-password-123", 600);
    const key = new URL(result.shareUrl).hash.slice(3);
    const [url, options] = request.mock.calls[0];
    expect(url).toBe("/api/secrets");
    const sent = JSON.parse(options.body);
    expect(Object.keys(sent).sort()).toEqual(["ciphertext", "iv", "revokeVerifier", "ttlSeconds", "version"]);
    expect(options.body).not.toContain("fake-password-123");
    expect(options.body).not.toContain(key);
    expect(options.body).not.toContain(result.revokeToken);
    expect(await decryptSecret(sent.ciphertext, sent.iv, key)).toBe("fake-password-123");
  });

  it("does not construct a link when creation fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await expect(createSecret("demo", 600)).rejects.toThrow("Unable to create");
  });

  it("rejects malformed success responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: "../bad", expiresAt: "invalid" })));
    await expect(createSecret("demo", 600)).rejects.toThrow("Invalid response");
  });
});
