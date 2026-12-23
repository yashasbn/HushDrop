-- Run as the migration owner after `npm run db:migrate`. Neon needs an initial
-- password to allow a Console reset. Keep login disabled until that reset.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hushdrop_app') THEN
    EXECUTE format(
      'CREATE ROLE hushdrop_app NOLOGIN PASSWORD %L',
      replace(gen_random_uuid()::text || upper(gen_random_uuid()::text), '-', '!')
    );
  ELSIF EXISTS (
    SELECT FROM pg_roles
    WHERE rolname = 'neon_superuser' AND pg_has_role('hushdrop_app', oid, 'MEMBER')
  ) THEN
    RAISE EXCEPTION 'hushdrop_app must not be a member of neon_superuser';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO hushdrop_app', current_database());
END
$$;

GRANT USAGE ON SCHEMA public TO hushdrop_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.secrets, public.rate_limits TO hushdrop_app;
