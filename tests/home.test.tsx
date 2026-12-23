import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import Home from "../src/app/page";

afterEach(() => vi.unstubAllEnvs());

describe("local demo landing page", () => {
  it.each(["production", "test"] as const)("keeps sharing disabled by default in %s", (mode) => {
    vi.stubEnv("NODE_ENV", mode);
    vi.stubEnv("HUSHDROP_DEMO_CREATE", mode === "production" ? "true" : "false");
    vi.stubEnv("HUSHDROP_PUBLIC_ORIGIN", "http://localhost:3000");
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/hushdrop");
    const html = renderToStaticMarkup(<Home />);
    expect(html).toContain("Not ready for secrets");
    expect(html).toContain("Use only fake");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("<form");
  });

  it("shows a sender only with a configured loopback demo", () => {
    vi.stubEnv("HUSHDROP_DEMO_CREATE", "true");
    vi.stubEnv("HUSHDROP_PUBLIC_ORIGIN", "https://example.com");
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/hushdrop");
    expect(renderToStaticMarkup(<Home />)).not.toContain("<textarea");
    vi.stubEnv("HUSHDROP_PUBLIC_ORIGIN", "http://localhost:3000");
    expect(renderToStaticMarkup(<Home />)).toContain("<textarea");
  });

  it("only shows experimental production sharing when the full gate is configured", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_TARGET_ENV", "production");
    vi.stubEnv("HUSHDROP_PUBLIC_ORIGIN", "https://example.test");
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/hushdrop");
    vi.stubEnv("RATE_LIMIT_SECRET", Buffer.alloc(32, 1).toString("base64url"));
    vi.stubEnv("HUSHDROP_PRODUCTION_SHARING", "");
    expect(renderToStaticMarkup(<Home />)).not.toContain("<textarea");
    vi.stubEnv("HUSHDROP_PRODUCTION_SHARING", "true");
    const html = renderToStaticMarkup(<Home />);
    expect(html).toContain("<textarea");
    expect(html).toContain("EXPERIMENTAL SHARING");
    expect(html).toContain("Use only fake credentials.");
    vi.stubEnv("RATE_LIMIT_SECRET", "invalid");
    expect(renderToStaticMarkup(<Home />)).not.toContain("<textarea");
  });
});
