import { expect, test } from "@playwright/test";
import { encryptSecret } from "../src/lib/crypto";

const id = "A".repeat(22);
const recipient = `/s/${id}`;

test("serves both pages with production protections and a fresh nonce per request", async ({ request }) => {
  const nonces = new Set<string>();
  for (const path of ["/", recipient]) {
    for (const method of ["GET", "GET", "HEAD"]) {
      const response = await request.fetch(path, { method, maxRedirects: 0 });
      expect(response.status()).toBe(200);
      const headers = response.headers();
      expect(headers["cache-control"]).toContain("no-store");
      expect(headers["strict-transport-security"]).toBe("max-age=31536000");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["x-vercel-cache"] ?? "MISS").toBe("MISS");
      const policy = headers["content-security-policy"];
      expect(policy).toContain("frame-ancestors 'none'");
      expect(policy).not.toMatch(/'unsafe-(eval|inline)'/);
      const nonce = /script-src 'nonce-([^']+)' 'strict-dynamic'/.exec(policy)?.[1];
      if (!nonce) throw new Error(`Missing script nonce on ${path}`);
      expect(policy).toContain(`style-src 'self' 'nonce-${nonce}'`);
      if (method === "GET") expect(await response.text()).toContain(`nonce="${nonce}"`);
      expect(nonces.has(nonce)).toBe(false);
      nonces.add(nonce);
    }
  }
});

test("keeps demo controls off and removes the fragment without claiming", async ({ page }) => {
  const mutations: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") mutations.push(new URL(request.url()).pathname);
  });
  await page.goto("/");
  await expect(page.getByText("Sharing disabled", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.goto(`${recipient}#k=${"A".repeat(43)}`);
  await expect(page).toHaveURL(recipient);
  await expect(page.getByText("Sharing is currently disabled.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reveal" })).toHaveCount(0);
  expect(mutations).toEqual([]);
});

test("rejects all sharing mutations while sharing is off", async ({ request, baseURL }) => {
  if (!baseURL) throw new Error("The production smoke tests require a base URL");
  const { payload, revokeToken } = await encryptSecret("fake smoke test message", 600);
  for (const [path, data] of [
    ["/api/secrets", payload],
    [`/api/secrets/${id}/claim`, undefined],
    [`/api/secrets/${id}/revoke`, { revokeToken }],
  ] as const) {
    const response = await request.post(path, { headers: { Origin: baseURL }, data, maxRedirects: 0 });
    expect(response.status()).toBe(503);
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(await response.json()).toEqual({ error: "Sharing is disabled or not configured" });
  }
});
