import { migrate } from "drizzle-orm/postgres-js/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { requireTestDatabaseUrl } from "./database-url";

/**
 * Rebuilds the *_test database from nothing and applies every migration, so
 * each run proves that migrations work on an empty database. Supabase's API
 * roles are simulated with Supabase's default grants, so the migrations must
 * actively revoke them.
 */
export default async function setup() {
  const client = postgres(requireTestDatabaseUrl(), {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  try {
    await client.unsafe(`
      drop schema if exists drizzle cascade;
      drop schema if exists public cascade;
      create schema public;
      do $$
      begin
        if exists (select from pg_roles where rolname = 'mm_app') then
          drop owned by mm_app;
        end if;
        if not exists (select from pg_roles where rolname = 'anon') then
          create role anon nologin;
        end if;
        if not exists (select from pg_roles where rolname = 'authenticated') then
          create role authenticated nologin;
        end if;
      end $$;
      grant usage on schema public to anon, authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant all on sequences to anon, authenticated;
      alter default privileges in schema public grant all on functions to anon, authenticated;
    `);
    await migrate(drizzle(client), {
      migrationsFolder: "src/server/db/migrations",
    });
  } finally {
    await client.end();
  }
}
