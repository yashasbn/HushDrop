CREATE TABLE "rate_limits" (
	"name" text PRIMARY KEY NOT NULL,
	"window_started" timestamp with time zone NOT NULL,
	"requests" integer NOT NULL,
	CONSTRAINT "rate_limits_requests_positive" CHECK ("rate_limits"."requests" > 0)
);
