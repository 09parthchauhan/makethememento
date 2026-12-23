import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import { expectPgError } from "./db";
import { requireTestDatabaseUrl } from "./database-url";

// Upgrades a database that already holds products from migration 0003 to the
// latest migration. It runs in its own disposable *_upgrade_test database,
// owned by a role without superuser or BYPASSRLS, like the Supabase owner, so
// forced row-level security applies to the migration's backfill.
const MIGRATIONS = "src/server/db/migrations";
const OWNER_ROLE = "mm_upgrade_owner_test";
const LAST_LEGACY_MIGRATION = "0003_designs_update_columns";
const LAST_BEFORE_PURCHASE_MODE = "0005_catalogue_privileges";
const LAST_BEFORE_COMPARE_AT = "0006_products_purchase_mode";

const testUrl = new URL(requireTestDatabaseUrl());
const testName = decodeURIComponent(testUrl.pathname.replace(/^\//, ""));
const upgradeName = `${testName.replace(/_test$/, "")}_upgrade_test`;
if (!/^[a-z0-9_]+_upgrade_test$/.test(upgradeName)) {
  throw new Error("The test database name is not usable for the upgrade test.");
}
const upgradeUrl = new URL(testUrl.href);
upgradeUrl.pathname = `/${upgradeName}`;

type Journal = { entries: { tag: string }[] };
const journal = JSON.parse(
  readFileSync(`${MIGRATIONS}/meta/_journal.json`, "utf8"),
) as Journal;

const tempDirs: string[] = [];

/** A migrations folder holding only the journal entries up to `tag`. */
function migrationsUpTo(tag: string): string {
  const index = journal.entries.findIndex((entry) => entry.tag === tag);
  if (index < 0) {
    throw new Error(`unknown migration ${tag}`);
  }
  const entries = journal.entries.slice(0, index + 1);
  const dir = mkdtempSync(join(tmpdir(), "mm-migrations-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "meta"));
  for (const entry of entries) {
    cpSync(`${MIGRATIONS}/${entry.tag}.sql`, join(dir, `${entry.tag}.sql`));
  }
  writeFileSync(
    join(dir, "meta", "_journal.json"),
    JSON.stringify({ ...journal, entries }),
  );
  return dir;
}

const connectionOptions = { max: 1, prepare: false, onnotice: () => {} };
const server = postgres(testUrl.href, connectionOptions);

afterAll(async () => {
  await server.unsafe(`drop database if exists "${upgradeName}" with (force)`);
  await server.unsafe(`drop role if exists ${OWNER_ROLE}`);
  await server.end();
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

beforeEach(async () => {
  await server.unsafe(`drop database if exists "${upgradeName}" with (force)`);
  await server.unsafe(`
    do $$
    begin
      if not exists (select from pg_roles where rolname = '${OWNER_ROLE}') then
        create role ${OWNER_ROLE} nologin nosuperuser nobypassrls;
      end if;
    end $$;
  `);
  await server.unsafe(`create database "${upgradeName}" owner ${OWNER_ROLE}`);
});

/** Applies migrations as the non-superuser owner role. */
async function migrateAsOwner(folder: string): Promise<void> {
  const client = postgres(upgradeUrl.href, connectionOptions);
  try {
    await client.unsafe(`set role ${OWNER_ROLE}`);
    await migrate(drizzle(client), { migrationsFolder: folder });
  } finally {
    await client.end();
  }
}

/** Superuser connection to the upgrade database, for setup and inspection. */
async function inspect<T>(
  fn: (sql: postgres.Sql) => Promise<T>,
  role?: string,
): Promise<T> {
  const client = postgres(upgradeUrl.href, connectionOptions);
  try {
    if (role) {
      await client.unsafe(`set role ${role}`);
    }
    return await fn(client);
  } finally {
    await client.end();
  }
}

const CANVAS_ID = "a0000000-0000-4000-8000-000000000001";
const ACRYLIC_ID = "a0000000-0000-4000-8000-000000000002";
const OTHER_ID = "a0000000-0000-4000-8000-000000000003";

async function insertLegacyProducts(otherType?: string): Promise<void> {
  await inspect(async (sql) => {
    await sql`
      insert into products (id, slug, name, description, product_type)
      values
        (${CANVAS_ID}, 'legacy-canvas', 'Legacy canvas', 'Synthetic', 'canvas'),
        (${ACRYLIC_ID}, 'legacy-acrylic', 'Legacy acrylic', 'Synthetic', 'acrylic')
    `;
    if (otherType) {
      await sql`
        insert into products (id, slug, name, description, product_type)
        values (${OTHER_ID}, 'legacy-other', 'Legacy other', 'Synthetic', ${otherType})
      `;
    }
    await sql`
      insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
      values (${CANVAS_ID}, '12 x 16 in', 12, 16, 4900)
    `;
    await sql`
      insert into product_templates (product_id, variant_label, template_image_key, print_area)
      values (${CANVAS_ID}, 'Wall canvas', 'templates/legacy.png', ${sql.json({ x: 0 })})
    `;
  });
}

async function appliedMigrations(): Promise<number> {
  return inspect(async (sql) => {
    const [row] = await sql<{ count: number }[]>`
      select count(*)::int as count from drizzle.__drizzle_migrations
    `;
    return row?.count ?? -1;
  });
}

describe("upgrading a database that already has products", () => {
  test("assigns legacy canvas and acrylic products to canvas-wall-art", async () => {
    await migrateAsOwner(migrationsUpTo(LAST_LEGACY_MIGRATION));
    await insertLegacyProducts();

    // Forced row-level security hides the rows from the owner, which is why
    // the backfill has to lift it for its own statements.
    const ownerSees = await inspect(
      (sql) =>
        sql<{ count: number }[]>`select count(*)::int as count from products`,
      OWNER_ROLE,
    );
    expect(ownerSees).toEqual([{ count: 0 }]);

    await migrateAsOwner(MIGRATIONS);

    expect(await appliedMigrations()).toBe(journal.entries.length);
    const state = await inspect(async (sql) => ({
      categories: await sql`
        select id, slug, name, sort_order as "sortOrder", active from categories order by sort_order
      `,
      products: await sql`
        select p.slug, c.slug as category, p.sort_order as "sortOrder"
        from products p join categories c on c.id = p.category_id order by p.slug
      `,
      categoryNullable: await sql`
        select is_nullable as nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'products' and column_name = 'category_id'
      `,
      forced: await sql`
        select relname as name, relforcerowsecurity as forced from pg_class
        where relname in ('products', 'categories', 'admin_audit_log') order by relname
      `,
      sizes: await sql`
        select active, sort_order as "sortOrder", attributes from product_sizes
      `,
      templates: await sql`
        select product_size_id as "sizeId", active, sort_order as "sortOrder" from product_templates
      `,
    }));

    expect(state.categories).toEqual([
      {
        id: "c47e9000-0000-4000-8000-000000000001",
        slug: "canvas-wall-art",
        name: "Canvas & Wall Art",
        sortOrder: 1,
        active: true,
      },
      {
        id: "c47e9000-0000-4000-8000-000000000002",
        slug: "posters-framed-prints",
        name: "Posters & Framed Prints",
        sortOrder: 2,
        active: true,
      },
      {
        id: "c47e9000-0000-4000-8000-000000000003",
        slug: "home-lifestyle",
        name: "Home & Lifestyle",
        sortOrder: 3,
        active: true,
      },
      {
        id: "c47e9000-0000-4000-8000-000000000004",
        slug: "personalized-gifts",
        name: "Personalized Gifts",
        sortOrder: 4,
        active: true,
      },
    ]);
    expect(state.products).toEqual([
      { slug: "legacy-acrylic", category: "canvas-wall-art", sortOrder: 0 },
      { slug: "legacy-canvas", category: "canvas-wall-art", sortOrder: 0 },
    ]);
    expect(state.categoryNullable).toEqual([{ nullable: "NO" }]);
    expect(state.forced).toEqual([
      { name: "admin_audit_log", forced: true },
      { name: "categories", forced: true },
      { name: "products", forced: true },
    ]);
    expect(state.sizes).toEqual([
      { active: true, sortOrder: 0, attributes: {} },
    ]);
    expect(state.templates).toEqual([
      { sizeId: null, active: true, sortOrder: 0 },
    ]);
  });

  test("gives products that exist before migration 0006 the 'buy' purchase mode", async () => {
    await migrateAsOwner(migrationsUpTo(LAST_BEFORE_PURCHASE_MODE));
    await inspect(async (sql) => {
      await sql`
        insert into products (id, category_id, slug, name, description, product_type, active)
        values
          (${CANVAS_ID}, 'c47e9000-0000-4000-8000-000000000001', 'legacy-canvas', 'Legacy canvas', 'Synthetic', 'canvas', true),
          (${ACRYLIC_ID}, 'c47e9000-0000-4000-8000-000000000001', 'legacy-acrylic', 'Legacy acrylic', 'Synthetic', 'acrylic', false)
      `;
      await sql`
        insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
        values (${CANVAS_ID}, '12 x 16 in', 12, 16, 4900)
      `;
    });

    await migrateAsOwner(MIGRATIONS);

    expect(await appliedMigrations()).toBe(journal.entries.length);
    const products = await inspect(
      (sql) => sql`
        select slug, purchase_mode as "purchaseMode", active from products order by slug
      `,
    );
    expect(products).toEqual([
      { slug: "legacy-acrylic", purchaseMode: "buy", active: false },
      { slug: "legacy-canvas", purchaseMode: "buy", active: true },
    ]);
    const forced = await inspect(
      (sql) =>
        sql`select relforcerowsecurity as forced from pg_class where relname = 'products'`,
    );
    expect(forced).toEqual([{ forced: true }]);
  });

  test("adds compare-at as switched off and empty for existing data, with its check and grants", async () => {
    await migrateAsOwner(migrationsUpTo(LAST_BEFORE_COMPARE_AT));
    await inspect(async (sql) => {
      await sql`
        insert into products (id, category_id, slug, name, description, product_type, active)
        values (${CANVAS_ID}, 'c47e9000-0000-4000-8000-000000000001', 'legacy-canvas', 'Legacy canvas', 'Synthetic', 'canvas', true)
      `;
      await sql`
        insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
        values
          (${CANVAS_ID}, '12 x 16 in', 12, 16, 4900),
          (${CANVAS_ID}, '16 x 20 in', 16, 20, 6900)
      `;
    });
    expect(await appliedMigrations()).toBe(7);

    await migrateAsOwner(MIGRATIONS);

    expect(await appliedMigrations()).toBe(journal.entries.length);
    const state = await inspect(async (sql) => ({
      sizes: await sql`
        select label, price_usd_cents as price, compare_at_price_usd_cents as "compareAt"
        from product_sizes order by label
      `,
      products: await sql`
        select slug, compare_at_enabled as enabled from products
      `,
      check: await sql`
        select pg_get_constraintdef(oid) as def from pg_constraint
        where conname = 'product_sizes_compare_at_check'
          and conrelid = 'public.product_sizes'::regclass
      `,
      // Column-level ACLs only: INSERT is table-level and already covers the
      // new columns, so each new column must carry just UPDATE for mm_app.
      grants: await sql`
        select c.relname as "table", a.attname as "column", a.attacl::text as acl
        from pg_attribute a join pg_class c on c.oid = a.attrelid
        where c.relnamespace = 'public'::regnamespace
          and ((c.relname = 'product_sizes' and a.attname = 'compare_at_price_usd_cents')
            or (c.relname = 'products' and a.attname = 'compare_at_enabled'))
        order by c.relname
      `,
    }));

    expect(state.sizes).toEqual([
      { label: "12 x 16 in", price: 4900, compareAt: null },
      { label: "16 x 20 in", price: 6900, compareAt: null },
    ]);
    expect(state.products).toEqual([{ slug: "legacy-canvas", enabled: false }]);
    expect(state.check).toHaveLength(1);
    expect(state.grants).toEqual([
      {
        table: "product_sizes",
        column: "compare_at_price_usd_cents",
        acl: `{mm_app=w/${OWNER_ROLE}}`,
      },
      {
        table: "products",
        column: "compare_at_enabled",
        acl: `{mm_app=w/${OWNER_ROLE}}`,
      },
    ]);
  });

  test("fails and changes nothing when a product has an unknown type", async () => {
    await migrateAsOwner(migrationsUpTo(LAST_LEGACY_MIGRATION));
    await insertLegacyProducts("mug");

    await expectPgError(migrateAsOwner(MIGRATIONS), "P0001");

    expect(await appliedMigrations()).toBe(4);
    const state = await inspect(async (sql) => ({
      categoriesTable:
        await sql`select to_regclass('public.categories')::text as name`,
      auditTable:
        await sql`select to_regclass('public.admin_audit_log')::text as name`,
      categoryColumn: await sql`
        select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'products' and column_name = 'category_id'
      `,
      productsForced: await sql`
        select relforcerowsecurity as forced from pg_class where relname = 'products'
      `,
      products: await sql`select count(*)::int as count from products`,
    }));
    expect(state).toEqual({
      categoriesTable: [{ name: null }],
      auditTable: [{ name: null }],
      categoryColumn: [],
      productsForced: [{ forced: true }],
      products: [{ count: 3 }],
    });
  });
});
