import postgres from "postgres";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifiedTlsUrl } from "../src/db/connection";

const neonPooled =
  "postgresql://hushdrop_app:fake-password@ep-quiet-sky-a1b2c3d4-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";

afterEach(() => vi.unstubAllEnvs());

async function resolved(url: string) {
  const client = postgres(verifiedTlsUrl(url));
  try {
    return client.options;
  } finally {
    await client.end();
  }
}

describe("database TLS", () => {
  it("verifies the certificate and hostname of a Neon pooled connection", async () => {
    const options = await resolved(neonPooled);
    expect(options.ssl).toBe("verify-full");
    expect(options.host).toEqual(["ep-quiet-sky-a1b2c3d4-pooler.ap-southeast-1.aws.neon.tech"]);
    expect(options.channel_binding).toBe("require");
  });

  it("overrides conflicting TLS settings without changing encoded credentials", async () => {
    const options = await resolved("postgres://u:p%23%40@db.example.com/app?sslmode=require&sslmode=disable&ssl=false");
    expect(options).toMatchObject({ ssl: "verify-full", user: "u", pass: "p#@", database: "app" });
  });

  it("rejects fragments that could hide the TLS option from the driver", () => {
    expect(() => verifiedTlsUrl("postgres://db.example.com/app#fragment")).toThrow("Invalid DATABASE_URL");
  });

  it.each([
    "postgres://u:p@localhost:5432/app",
    "postgres://u:p@127.0.0.1:54329/app",
    "postgres://u:p@[::1]:5432/app",
  ])("preserves local settings: %s", async (url) => {
    expect((await resolved(`${url}?sslmode=disable`)).ssl).toBe(false);
    expect((await resolved(`${url}?sslmode=verify-full`)).ssl).toBe("verify-full");
  });

  it.each([
    ["postgres://u:p@localhost/app?host=db.example.com", "db.example.com"],
    ["postgres://u:p@localhost,db.example.com/app", "db.example.com"],
    ["postgres://u:p@localhost@db.example.com/app", "db.example.com"],
    ["postgres://u:p@localhost.example.com/app", "localhost.example.com"],
    ["postgres://u:p@localhost:5432,db.example.com:5432/app", "db.example.com"],
  ])("requires verified TLS when the driver may connect elsewhere: %s", async (url, host) => {
    const options = await resolved(url);
    expect(options.host).toContain(host);
    expect(options.ssl).toBe("verify-full");
  });

  it("requires verified TLS when PGHOST supplies the host", async () => {
    vi.stubEnv("PGHOST", "db.example.com");
    const options = await resolved("postgres:///app");
    expect(options.host).toEqual(["db.example.com"]);
    expect(options.ssl).toBe("verify-full");
  });
});
