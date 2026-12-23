import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { databaseOptions, verifiedTlsUrl } from "../src/db/connection";

const neonPooled =
  "postgresql://hushdrop_app:fake-password@ep-quiet-sky-a1b2c3d4-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";

async function resolved(url: string, options = databaseOptions(url)) {
  const client = postgres(url, options);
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

  it("cannot be downgraded by the URL for remote hosts", async () => {
    expect((await resolved("postgres://u:p@db.example.com/app?sslmode=disable")).ssl).toBe("verify-full");
  });

  it.each([
    "postgres://u:p@localhost:5432/app",
    "postgres://u:p@127.0.0.1:54329/app",
    "postgres://u:p@[::1]:5432/app",
  ])("leaves loopback connections to the URL: %s", async (url) => {
    expect((await resolved(url)).ssl).toBe(false);
  });

  it.each([
    ["postgres://u:p@localhost/app?host=db.example.com", "db.example.com"],
    ["postgres://u:p@localhost,db.example.com/app", "db.example.com"],
    ["postgres://u:p@localhost@db.example.com/app", "db.example.com"],
    ["postgres://u:p@localhost.example.com/app", "localhost.example.com"],
    ["postgres:///app", "localhost"],
  ])("requires verified TLS when the driver may connect elsewhere: %s", async (url, host) => {
    const options = await resolved(url);
    expect(options.host).toContain(host);
    expect(options.ssl).toBe("verify-full");
  });

  it("forces verified TLS in migration URLs without touching credentials", async () => {
    const options = await resolved(verifiedTlsUrl(neonPooled), {});
    expect(options).toMatchObject({ ssl: "verify-full", user: "hushdrop_app", pass: "fake-password", database: "neondb" });
    expect(options.channel_binding).toBe("require");
    expect(verifiedTlsUrl("postgres://u:p@127.0.0.1:54329/app")).toBe("postgres://u:p@127.0.0.1:54329/app");
  });
});
