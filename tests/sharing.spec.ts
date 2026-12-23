import { expect, test, type Locator, type Page } from "@playwright/test";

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

async function borderContrast(control: Locator, background: "control" | "card") {
  return control.evaluate((element, surface) => {
    function luminance(rgb: string) {
      const channels = rgb.match(/\d+/g);
      if (!channels || channels.length < 3) throw new Error(`Unsupported color: ${rgb}`);
      const values = channels.slice(0, 3).map((channel) => {
        const value = Number(channel) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
    }
    const border = luminance(getComputedStyle(element).borderTopColor);
    const backgroundElement = surface === "card" ? element.closest(".preview") : element;
    if (!backgroundElement) throw new Error("Missing card background");
    const background = luminance(getComputedStyle(backgroundElement).backgroundColor);
    return (Math.max(border, background) + 0.05) / (Math.min(border, background) + 0.05);
  }, background);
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

test("updates a persistent copy status for repeated success and failure", async ({ page }) => {
  await page.addInitScript(() => {
    let attempts = 0;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () => new Promise<void>((resolve, reject) => {
          const attempt = ++attempts;
          window.addEventListener("finish-copy", () => {
            if (attempt === 3) reject(new Error("Clipboard unavailable"));
            else resolve();
          }, { once: true });
        }),
      },
    });
  });
  await page.route("**/api/secrets", (route) => route.fulfill({
    status: 201,
    json: { id: "A".repeat(22), expiresAt: "2030-01-01T00:00:00.000Z" },
  }));
  await create(page);

  const status = page.getByRole("status");
  await expect(status).toBeEmpty();
  await status.evaluate((element) => { element.dataset.copyStatus = "original"; });
  const copy = page.getByRole("button", { name: "Copy link" });
  for (const expected of ["Copied to clipboard.", "Copied to clipboard.", "Could not copy. Select the text and copy it manually."]) {
    await copy.click();
    await expect(status).toBeEmpty();
    await page.evaluate(() => window.dispatchEvent(new Event("finish-copy")));
    await expect(status).toHaveText(expected);
    await expect(status).toHaveAttribute("data-copy-status", "original");
  }
});

test("allows keyboard selection of the revealed message if copying fails", async ({ page, context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async () => { throw new Error("Clipboard unavailable"); } },
    });
  });
  const link = await create(page);
  const recipient = await context.newPage();
  await open(recipient, link);
  await recipient.getByRole("button", { name: "Reveal" }).press("Enter");
  await expect(recipient.getByRole("heading", { name: "Revealed once." })).toBeFocused();
  const revealed = recipient.locator("pre");
  await recipient.keyboard.press("Tab");
  await expect(revealed).toBeFocused();
  await expect(revealed).toHaveText(message);
  await recipient.keyboard.press("Tab");
  await recipient.keyboard.press("Enter");
  await expect(recipient.getByRole("status")).toContainText("Select the text and copy it manually.");
  await recipient.keyboard.press("Tab");
  await expect(recipient.getByRole("button", { name: "Select message" })).toBeFocused();
  await recipient.keyboard.press("Enter");
  await expect(revealed).toBeFocused();
  expect(await recipient.evaluate(() => window.getSelection()?.toString())).toBe(message);
  await recipient.evaluate(() => {
    const original = window.getSelection;
    window.getSelection = () => null;
    window.addEventListener("restore-selection", () => { window.getSelection = original; }, { once: true });
  });
  await recipient.getByRole("button", { name: "Select message" }).click();
  await expect(recipient.getByRole("main").getByRole("alert")).toHaveText("Could not select the message. Select it manually.");
  await recipient.evaluate(() => window.dispatchEvent(new Event("restore-selection")));
  await recipient.getByRole("button", { name: "Select message" }).click();
  await expect(recipient.getByRole("main").getByRole("alert")).toHaveCount(0);
  expect(await recipient.evaluate(() => window.getSelection()?.toString())).toBe(message);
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
  await expect(recipient.getByRole("main").getByRole("alert")).toBeFocused();
  await page.getByRole("button", { name: "Revoke link" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Link revoked" })).toBeVisible();
  await expect(page.getByLabel("Your message")).toBeFocused();
  await open(recipient, link);
  await recipient.getByRole("button", { name: "Reveal" }).click();
  await expect(recipient.getByRole("main").getByRole("alert")).toContainText("Link unavailable");
});

test("reopening a link after an error restores focus without claiming it", async ({ page, context }) => {
  const link = await create(page);
  const recipient = await context.newPage();
  await open(recipient, `${link.split("#")[0]}#k=${"a".repeat(43)}`);
  let claims = 0;
  recipient.on("request", (request) => {
    if (request.url().endsWith("/claim")) claims++;
  });
  await recipient.getByRole("button", { name: "Reveal" }).press("Enter");
  await expect(recipient.getByRole("main").getByRole("alert")).toBeFocused();
  await recipient.evaluate((hash) => { window.location.hash = hash; }, new URL(link).hash);
  await expect(recipient.getByRole("button", { name: "Reveal" })).toBeFocused();
  expect(claims).toBe(0);
  await recipient.keyboard.press("Enter");
  await expect(recipient.locator("pre")).toHaveText(message);
  expect(claims).toBe(1);
});

test("reopening a link does not steal focus from outside the card", async ({ page, context }) => {
  const link = await create(page);
  const recipient = await context.newPage();
  await open(recipient, `${link.split("#")[0]}#k=${"a".repeat(43)}`);
  await recipient.getByRole("button", { name: "Reveal" }).press("Enter");
  await expect(recipient.getByRole("main").getByRole("alert")).toBeFocused();
  await recipient.locator("footer").evaluate((footer) => {
    footer.tabIndex = -1;
    footer.focus();
  });
  await recipient.evaluate((hash) => { window.location.hash = hash; }, new URL(link).hash);
  await expect(recipient.getByRole("button", { name: "Reveal" })).toBeVisible();
  await expect(recipient.locator("footer")).toBeFocused();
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

test("exposes the UTF-8 size limit through a persistent alert", async ({ page }) => {
  await page.goto("/");
  const input = page.getByLabel("Your message");
  const alert = page.getByRole("main").getByRole("alert");
  const submit = page.getByRole("button", { name: "Create link" });
  await expect(alert).toBeEmpty();
  await alert.evaluate((element) => { element.dataset.sizeAlert = "original"; });
  await input.fill("é".repeat(5121));
  await expect(submit).toBeDisabled();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAccessibleDescription("Message too large. 10242 / 10240 UTF-8 bytes");
  await expect(alert).toHaveText("Message too large. ");
  await input.fill("é".repeat(5122));
  await expect(alert).toHaveText("Message too large. ");
  await input.fill("é".repeat(5120));
  await expect(alert).toBeEmpty();
  await expect(input).toHaveAttribute("aria-invalid", "false");
  await expect(submit).toBeEnabled();
  await input.fill("é".repeat(5121));
  await expect(alert).toHaveText("Message too large. ");
  await expect(alert).toHaveAttribute("data-size-alert", "original");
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

test("keeps keyboard focus in the sharing flow after its controls change", async ({ page, context }) => {
  await page.goto("/");
  const input = page.getByLabel("Your message");
  await input.fill(message);
  const createButton = page.getByRole("button", { name: "Create link" });
  await createButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Your link is ready." })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("One-time link")).toBeFocused();
  await page.getByRole("button", { name: "Start over" }).press("Enter");
  await expect(input).toBeFocused();

  await input.fill(message);
  await createButton.press("Enter");
  const link = await page.getByLabel("One-time link").inputValue();
  const recipient = await context.newPage();
  await open(recipient, link);
  let releaseClaim!: () => void;
  const claimBlocked = new Promise<void>((resolve) => { releaseClaim = resolve; });
  await recipient.route("**/claim", async (route) => {
    await claimBlocked;
    await route.continue();
  });
  await recipient.getByRole("button", { name: "Reveal" }).press("Enter");
  await expect(recipient.getByRole("status")).toHaveText("Revealing message...");
  releaseClaim();
  await expect(recipient.getByRole("heading", { name: "Revealed once." })).toBeFocused();
  await recipient.keyboard.press("Tab");
  await expect(recipient.locator("pre")).toBeFocused();
  await recipient.getByRole("button", { name: "Clear message" }).press("Enter");
  await expect(recipient.getByRole("status")).toBeFocused();
});

test("announces loading and preserves keyboard access after creation and revocation failures", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your message").fill(message);
  let releaseCreate!: () => void;
  const createBlocked = new Promise<void>((resolve) => { releaseCreate = resolve; });
  await page.route("**/api/secrets", async (route) => {
    await createBlocked;
    await route.fulfill({ status: 503 });
  });
  await page.getByRole("button", { name: "Create link" }).press("Enter");
  await expect(page.getByRole("status")).toHaveText("Creating link...");
  releaseCreate();
  await expect(page.getByRole("main").getByRole("alert").filter({ hasText: "Could not create a link" })).toBeFocused();
  await expect(page.getByLabel("Your message")).toHaveValue(message);
  await page.unroute("**/api/secrets");
  await page.getByRole("button", { name: "Create link" }).press("Enter");
  await expect(page.getByLabel("One-time link")).toBeVisible();

  let releaseRevoke!: () => void;
  const revokeBlocked = new Promise<void>((resolve) => { releaseRevoke = resolve; });
  await page.route("**/revoke", async (route) => {
    await revokeBlocked;
    await route.fulfill({ status: 503 });
  });
  await page.getByRole("button", { name: "Revoke link" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Revoking link..." })).toBeVisible();
  releaseRevoke();
  await expect(page.getByRole("main").getByRole("alert")).toBeFocused();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Could not confirm revocation");
  await page.unroute("**/revoke");
  await page.getByRole("button", { name: "Revoke link" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Link revoked" })).toBeVisible();
});

test("does not move focus back to the card after the user leaves during creation", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your message").fill(message);
  let releaseCreate!: () => void;
  const createBlocked = new Promise<void>((resolve) => { releaseCreate = resolve; });
  await page.route("**/api/secrets", async (route) => {
    await createBlocked;
    await route.continue();
  });
  await page.getByRole("button", { name: "Create link" }).press("Enter");
  await expect(page.getByRole("status")).toHaveText("Creating link...");
  await page.locator("footer").evaluate((footer) => {
    footer.tabIndex = -1;
    footer.focus();
  });
  await expect(page.locator("footer")).toBeFocused();
  releaseCreate();
  await expect(page.getByLabel("One-time link")).toBeVisible();
  await expect(page.locator("footer")).toBeFocused();
});

test("interactive control borders contrast against their surfaces and keyboard focus is visible", async ({ page, context }) => {
  await page.goto("/");
  const input = page.getByLabel("Your message");
  const expiry = page.getByLabel("Expires in");
  for (const control of [input, expiry]) {
    expect(await borderContrast(control, "card")).toBeGreaterThanOrEqual(3);
    expect(await borderContrast(control, "control")).toBeGreaterThanOrEqual(3);
  }
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await expect(input).toHaveCSS("outline-style", "solid");
  await input.fill(message);
  await page.getByRole("button", { name: "Create link" }).press("Enter");
  const linkInput = page.getByLabel("One-time link");
  expect(await borderContrast(linkInput, "card")).toBeGreaterThanOrEqual(3);
  expect(await borderContrast(linkInput, "control")).toBeGreaterThanOrEqual(3);
  const link = await linkInput.inputValue();
  const revoke = page.getByRole("button", { name: "Revoke link" });
  expect(await borderContrast(revoke, "card")).toBeGreaterThanOrEqual(3);
  await revoke.hover();
  expect(await borderContrast(revoke, "control")).toBeGreaterThanOrEqual(3);

  const recipient = await context.newPage();
  await open(recipient, link);
  await recipient.getByRole("button", { name: "Reveal" }).click();
  expect(await borderContrast(recipient.getByRole("button", { name: "Clear message" }), "card"))
    .toBeGreaterThanOrEqual(3);
});
