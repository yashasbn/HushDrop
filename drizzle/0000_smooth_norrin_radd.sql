CREATE TYPE "public"."secret_status" AS ENUM('active', 'consumed', 'revoked', 'expired');--> statement-breakpoint
CREATE TABLE "secrets" (
	"id" text PRIMARY KEY NOT NULL,
	"ciphertext" "bytea",
	"iv" "bytea",
	"crypto_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"status" "secret_status" DEFAULT 'active' NOT NULL,
	"revoke_verifier" "bytea" NOT NULL,
	CONSTRAINT "secrets_id_format" CHECK ("secrets"."id" ~ '^[A-Za-z0-9_-]{22}$'),
	CONSTRAINT "secrets_version_positive" CHECK ("secrets"."crypto_version" > 0),
	CONSTRAINT "secrets_expiry_after_creation" CHECK ("secrets"."expires_at" > "secrets"."created_at"),
	CONSTRAINT "secrets_revoke_verifier_length" CHECK (octet_length("secrets"."revoke_verifier") = 32),
	CONSTRAINT "secrets_lifecycle" CHECK ((
        ("secrets"."status" = 'active' AND "secrets"."ciphertext" IS NOT NULL AND octet_length("secrets"."ciphertext") BETWEEN 16 AND 10256 AND "secrets"."iv" IS NOT NULL AND octet_length("secrets"."iv") = 12 AND "secrets"."claimed_at" IS NULL AND "secrets"."revoked_at" IS NULL)
        OR ("secrets"."status" = 'consumed' AND "secrets"."ciphertext" IS NULL AND "secrets"."iv" IS NULL AND "secrets"."claimed_at" IS NOT NULL AND "secrets"."revoked_at" IS NULL)
        OR ("secrets"."status" = 'revoked' AND "secrets"."ciphertext" IS NULL AND "secrets"."iv" IS NULL AND "secrets"."claimed_at" IS NULL AND "secrets"."revoked_at" IS NOT NULL)
        OR ("secrets"."status" = 'expired' AND "secrets"."ciphertext" IS NULL AND "secrets"."iv" IS NULL AND "secrets"."claimed_at" IS NULL AND "secrets"."revoked_at" IS NULL)
      ))
);
--> statement-breakpoint
CREATE INDEX "secrets_expiry_idx" ON "secrets" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "secrets_active_expiry_idx" ON "secrets" USING btree ("expires_at") WHERE "secrets"."status" = 'active';