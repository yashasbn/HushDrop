import { sql } from "drizzle-orm";
import {
  check,
  customType,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const secretStatus = pgEnum("secret_status", [
  "active",
  "consumed",
  "revoked",
  "expired",
]);

export const secrets = pgTable(
  "secrets",
  {
    id: text("id").primaryKey(),
    ciphertext: bytea("ciphertext"),
    iv: bytea("iv"),
    cryptoVersion: integer("crypto_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    status: secretStatus("status").notNull().default("active"),
    revokeVerifier: bytea("revoke_verifier").notNull(),
  },
  (table) => [
    index("secrets_expiry_idx").on(table.expiresAt),
    index("secrets_active_expiry_idx")
      .on(table.expiresAt)
      .where(sql`${table.status} = 'active'`),
    check("secrets_id_format", sql`${table.id} ~ '^[A-Za-z0-9_-]{22}$'`),
    check("secrets_version_positive", sql`${table.cryptoVersion} > 0`),
    check("secrets_expiry_after_creation", sql`${table.expiresAt} > ${table.createdAt}`),
    check("secrets_revoke_verifier_length", sql`octet_length(${table.revokeVerifier}) = 32`),
    check(
      "secrets_lifecycle",
      sql`(
        (${table.status} = 'active' AND ${table.ciphertext} IS NOT NULL AND octet_length(${table.ciphertext}) BETWEEN 16 AND 10256 AND ${table.iv} IS NOT NULL AND octet_length(${table.iv}) = 12 AND ${table.claimedAt} IS NULL AND ${table.revokedAt} IS NULL)
        OR (${table.status} = 'consumed' AND ${table.ciphertext} IS NULL AND ${table.iv} IS NULL AND ${table.claimedAt} IS NOT NULL AND ${table.revokedAt} IS NULL)
        OR (${table.status} = 'revoked' AND ${table.ciphertext} IS NULL AND ${table.iv} IS NULL AND ${table.claimedAt} IS NULL AND ${table.revokedAt} IS NOT NULL)
        OR (${table.status} = 'expired' AND ${table.ciphertext} IS NULL AND ${table.iv} IS NULL AND ${table.claimedAt} IS NULL AND ${table.revokedAt} IS NULL)
      )`,
    ),
  ],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    name: text("name").primaryKey(),
    windowStarted: timestamp("window_started", { withTimezone: true }).notNull(),
    requests: integer("requests").notNull(),
  },
  (table) => [check("rate_limits_requests_positive", sql`${table.requests} > 0`)],
);
