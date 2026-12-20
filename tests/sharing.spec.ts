import { expect, test, type Page } from "@playwright/test";

const message = "  demo\nsecond line <test>  ";

async function create(page: Page) {
  await page.goto("/");
  await page.getByLabel("Your message").fill(message);
  await page.getByRole("button", { name: "Create link" }).click();
  return page.getByLabel("One-time link").inputValue();
}

async function open(page: Page, link: string) {
  await page.goto(link);
  await expect(page).toHaveURL(new URL(link).pathname);
  await expect(page.getByRole("button", { name: "Reveal" })).toBeEnabled();
}

test("copies only on request, without putting the revocation token in the link", async ({ page, context }) => {
  await context.addInitScript(() => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => { copied = value; },
        readText: async () => copied,
      },
    });
  });
  const link = await create(page);
  expect(new URL(link).hash).toMatch(/^#k=[A-Za-z0-9_-]{43}$/);
  expect(new URL(link).search).toBe("");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("");
  await page.getByRole("button", { name: "Copy link" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  const recipient = await context.newPage();
  await open(recipient, link);
  await recipient.getByRole("button", { name: "Reveal" }).click();
  const copy = recipient.getByRole("button", { name: "Copy message" });
  await expect(copy).toBeVisible();
  expect(await recipient.evaluate(() => navigator.clipboard.readText())).toBe("");
  await copy.click();
  expect(await recipient.evaluate(() => navigator.clipboard.readText())).toBe(message);
});

test("previews do not consume, and only an explicit reveal gets the message once", async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const link = await create(page);
  const { pathname } = new URL(link);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const head = await page.request.head(pathname);
  expect(head.status()).toBe(200);
  const preview = await page.request.get(pathname);
  expect(preview.status()).toBe(200);
  expect(preview.headers()["cache-control"]).toContain("no-store");
  const policy = preview.headers()["content-security-policy"];
  expect(policy).toMatch(/script-src 'nonce-[^']+' 'strict-dynamic'/);
  expect(policy).not.toBe(head.headers()["content-security-policy"]);
  expect((await preview.text()).includes(message)).toBe(false);

  const recipient = await context.newPage();
  await recipient.setViewportSize({ width: 320, height: 700 });
  const claims: string[] = [];
  recipient.on("request", (request) => {
    if (request.url().endsWith("/claim")) claims.push(request.postData() ?? "");
  });
  await open(recipient, link);
  expect(claims).toHaveLength(0);
  await recipient.getByRole("button", { name: "Reveal" }).press("Enter");
  await expect(recipient.locator("pre")).toHaveJSProperty("textContent", message);
  expect(claims).toEqual([""]);
  expect(await recipient.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await recipient.getByRole("button", { name: "Clear message" }).click();
  await expect(recipient.locator("pre")).toHaveCount(0);

  const replay = await context.newPage();
  await open(replay, link);
  await replay.getByRole("button", { name: "Reveal" }).click();
  await expect(replay.getByRole("main").getByRole("alert")).toContainText("Link unavailable");
});

test("a malformed key does not burn the link, and the sender can still revoke it", async ({ page, context }) => {
  const link = await create(page);
  const recipient = await context.newPage();
  await open(recipient, `${link.split("#")[0]}#k=${"a".repeat(43)}`);
  await recipient.getByRole("button", { name: "Reveal" }).click();
  await expect(recipient.getByRole("main").getByRole("alert")).toContainText("invalid link");
  await page.getByRole("button", { name: "Revoke link" }).click();
  await expect(page.getByRole("status")).toContainText("Link revoked");
  await open(recipient, link);
  await recipient.getByRole("button", { name: "Reveal" }).click();
  await expect(recipient.getByRole("main").getByRole("alert")).toContainText("Link unavailable");
});

test("losing the response after commit never automatically retries or restores a claim", async ({ page, context }) => {
  const link = await create(page);
  const recipient = await context.newPage();
  let claims = 0;
  await recipient.route("**/claim", async (route) => {
    claims++;
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort();
  });
  await open(recipient, link);
  await recipient.getByRole("button", { name: "Reveal" }).click();
  await expect(recipient.getByRole("main").getByRole("alert")).toContainText("retrying cannot recover it");
  expect(claims).toBe(1);
  const replay = await context.newPage();
  await open(replay, link);
  await replay.getByRole("button", { name: "Reveal" }).click();
  await expect(replay.getByRole("main").getByRole("alert")).toContainText("Link unavailable");
});

test("enforces the UTF-8 byte limit and sends the selected expiry", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Expires in")).toHaveValue("600");
  await page.getByLabel("Expires in").selectOption("300");
  const input = page.getByLabel("Your message");
  const submit = page.getByRole("button", { name: "Create link" });
  await input.fill("é".repeat(5121));
  await expect(submit).toBeDisabled();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Message too large");
  await input.fill("é".repeat(5120));
  const request = page.waitForRequest("**/api/secrets");
  await submit.click();
  expect((await request).postDataJSON().ttlSeconds).toBe(300);
  await expect(page.getByLabel("One-time link")).toBeVisible();
});
