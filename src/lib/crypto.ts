export const MAX_PLAINTEXT_BYTES = 10 * 1024;
export const SECRET_TTLS = [300, 600, 1800, 3600, 86400] as const;
export type SecretTtl = (typeof SECRET_TTLS)[number];

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  version: 1;
  ttlSeconds: SecretTtl;
  revokeVerifier: string;
}

function encode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) {
    throw new Error("Invalid base64url encoding");
  }
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (encode(bytes) !== value) throw new Error("Non-canonical base64url encoding");
  return bytes;
}

export function isSecretKey(value: string): boolean {
  if (value.length !== 43) return false;
  try {
    return decode(value).byteLength === 32;
  } catch {
    return false;
  }
}

export async function encryptSecret(
  plaintext: string,
  ttlSeconds: SecretTtl,
): Promise<{ payload: EncryptedPayload; key: string; revokeToken: string }> {
  if (!SECRET_TTLS.some((ttl) => ttl === ttlSeconds)) throw new Error("Invalid expiration");
  if (!plaintext.isWellFormed()) throw new Error("Secret contains invalid Unicode");
  const bytes = new TextEncoder().encode(plaintext);
  if (bytes.byteLength > MAX_PLAINTEXT_BYTES) throw new Error("Secret exceeds 10 KiB");
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const revokeToken = crypto.getRandomValues(new Uint8Array(32));
  const [ciphertext, rawKey, verifier] = await Promise.all([
    crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes),
    crypto.subtle.exportKey("raw", key),
    crypto.subtle.digest("SHA-256", revokeToken),
  ]);
  return {
    payload: {
      ciphertext: encode(new Uint8Array(ciphertext)),
      iv: encode(iv),
      version: 1,
      ttlSeconds,
      revokeVerifier: encode(new Uint8Array(verifier)),
    },
    key: encode(new Uint8Array(rawKey)),
    revokeToken: encode(revokeToken),
  };
}

export async function decryptSecret(ciphertext: string, iv: string, key: string): Promise<string> {
  const rawKey = decode(key);
  const nonce = decode(iv);
  if (rawKey.byteLength !== 32 || nonce.byteLength !== 12) throw new Error("Invalid key or IV");
  const cryptoKey = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, cryptoKey, decode(ciphertext));
  return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
}
