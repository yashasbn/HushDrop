import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Home from "../src/app/page";

describe("foundation landing page", () => {
  it("clearly identifies the vault as unavailable and warns against real secrets", () => {
    const html = renderToStaticMarkup(<Home />);
    expect(html).toContain("Not ready for secrets");
    expect(html).toContain("Use only fake");
    expect(html).toContain("Not approved for enterprise credentials");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("<form");
  });
});
