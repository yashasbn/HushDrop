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
});
