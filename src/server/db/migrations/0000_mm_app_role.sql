-- Least-privilege group role for the application. Roles are cluster-wide, so
-- creation is idempotent. Each environment's login role is granted membership
-- by hand; no login role or password is ever stored in this repository.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mm_app') THEN
    CREATE ROLE mm_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;
