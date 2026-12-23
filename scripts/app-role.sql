-- Least-privilege role for the deployed app. Run it as the role that runs the
-- migrations (on Neon, neondb_owner), after `npm run db:migrate`:
--
--   psql "$OWNER_URL" -v ON_ERROR_STOP=1 -1 -f scripts/app-role.sql
--
-- The role starts with a random password that is never shown or typed. Give it
-- a real one with Neon's "Reset password", which keeps the password out of SQL.
-- The script is safe to run again; it then only reapplies the grants.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hushdrop_app') THEN
    EXECUTE format(
      'CREATE ROLE hushdrop_app LOGIN PASSWORD %L',
      replace(gen_random_uuid()::text || upper(gen_random_uuid()::text), '-', '!')
    );
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO hushdrop_app', current_database());
END
$$;

GRANT USAGE ON SCHEMA public TO hushdrop_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON secrets, rate_limits TO hushdrop_app;

-- Tables that later migrations create get the same access, as long as the same
-- role runs those migrations.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hushdrop_app;
