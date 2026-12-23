import { sql, type SQL } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import type { DbActor } from "@/server/db/actor";
import { insertAdminAuditEntry } from "@/server/db/insert";
import { adminAuditLog } from "@/server/db/schema";

import {
  asApp,
  connectAsOwner,
  expectPgError,
  SQLSTATE,
  type TestTx,
} from "./db";
import { resetData, seedScenario, type Scenario } from "./fixtures";

// Catalogue tables, their privileges and the append-only admin audit log
// (migrations 0004_catalogue_categories and 0005_catalogue_privileges).
// Statements are raw SQL so every column a grant covers is named explicitly.
const { db, close } = connectAsOwner();
afterAll(close);

const RAISE_EXCEPTION = "P0001";

async function ownerRows<T>(query: SQL): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

async function ownerId(query: SQL): Promise<string> {
  const [row] = await ownerRows<{ id: string }>(query);
  if (!row) {
    throw new Error("catalogue fixture returned no row");
  }
  return row.id;
}

async function appRows<T>(tx: TestTx, query: SQL): Promise<T[]> {
  return (await tx.execute(query)) as unknown as T[];
}

/** Synthetic catalogue rows, all with a catalogue- slug prefix. */
async function seedCatalogue() {
  const categoryId = await ownerId(
    sql`select id from categories where slug = 'canvas-wall-art'`,
  );
  const archivedCategoryId = await ownerId(sql`
    insert into categories (slug, name, active)
    values ('catalogue-archived', 'Catalogue archived', false) returning id
  `);
  const product = (slug: string, category: string, active = true) =>
    ownerId(sql`
      insert into products (category_id, slug, name, description, product_type, active)
      values (${category}, ${slug}, ${slug}, 'Synthetic test product', 'canvas', ${active})
      returning id
    `);
  const productId = await product("catalogue-live", categoryId);
  const otherProductId = await product("catalogue-other", categoryId);
  const archivedProductId = await product(
    "catalogue-archived-product",
    categoryId,
    false,
  );
  const hiddenProductId = await product(
    "catalogue-hidden-by-category",
    archivedCategoryId,
  );
  const size = (productFor: string, label: string, active = true) =>
    ownerId(sql`
      insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents, active)
      values (${productFor}, ${label}, 10, 10, 4900, ${active}) returning id
    `);
  const sizeId = await size(productId, "10 x 10 in");
  const archivedSizeId = await size(productId, "20 x 20 in", false);
  const otherSizeId = await size(otherProductId, "10 x 10 in");
  const archivedProductSizeId = await size(archivedProductId, "10 x 10 in");
  const hiddenSizeId = await size(hiddenProductId, "10 x 10 in");
  const template = (
    productFor: string,
    sizeFor: string | null,
    label: string,
    active = true,
  ) =>
    ownerId(sql`
      insert into product_templates (product_id, product_size_id, variant_label, template_image_key, print_area, active)
      values (${productFor}, ${sizeFor}, ${label}, 'templates/catalogue/test.png',
        ${JSON.stringify({ x: 0, y: 0, width: 100, height: 100 })}::jsonb, ${active})
      returning id
    `);
  const templateId = await template(productId, null, "Standard");
  const sizedTemplateId = await template(productId, sizeId, "Standard");
  const archivedTemplateId = await template(productId, null, "Old", false);
  const hiddenTemplateId = await template(hiddenProductId, null, "Standard");
  // Active itself, but attached to an archived size.
  const archivedSizeTemplateId = await template(
    productId,
    archivedSizeId,
    "Archived size",
  );
  return {
    categoryId,
    archivedCategoryId,
    productId,
    otherProductId,
    archivedProductId,
    hiddenProductId,
    sizeId,
    archivedSizeId,
    otherSizeId,
    archivedProductSizeId,
    hiddenSizeId,
    templateId,
    sizedTemplateId,
    archivedTemplateId,
    hiddenTemplateId,
    archivedSizeTemplateId,
  };
}

let s: Scenario;
let c: Awaited<ReturnType<typeof seedCatalogue>>;
beforeEach(async () => {
  await resetData(db);
  s = await seedScenario(db);
  c = await seedCatalogue();
});

const noActor = (): DbActor | null => null;
const publicActor = (): DbActor => ({ kind: "public" });
const guest = (): DbActor => ({
  kind: "guest",
  guestSessionHash: s.guestSessionA,
});
const customer = (): DbActor => ({
  kind: "customer",
  customerId: s.customerA.id,
});
const staff = (): DbActor => ({ kind: "staff", adminUserId: s.staff.id });
const admin = (): DbActor => ({ kind: "admin", adminUserId: s.admin.id });
const system = (): DbActor => ({ kind: "system" });

const CATALOGUE_TABLES = [
  "categories",
  "products",
  "product_sizes",
  "product_templates",
] as const;
type CatalogueTable = (typeof CATALOGUE_TABLES)[number];

async function visibleIds(
  actor: DbActor | null,
  table: CatalogueTable,
  candidates: string[],
): Promise<string[]> {
  const list = sql.join(
    candidates.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = await asApp(db, actor, (tx) =>
    appRows<{ id: string }>(
      tx,
      sql`select id from ${sql.identifier(table)} where id in (${list})`,
    ),
  );
  return rows.map((row) => row.id).sort();
}

function catalogueIds(table: CatalogueTable): string[] {
  switch (table) {
    case "categories":
      return [c.categoryId, c.archivedCategoryId];
    case "products":
      return [
        c.productId,
        c.otherProductId,
        c.archivedProductId,
        c.hiddenProductId,
      ];
    case "product_sizes":
      return [
        c.sizeId,
        c.archivedSizeId,
        c.otherSizeId,
        c.archivedProductSizeId,
        c.hiddenSizeId,
      ];
    case "product_templates":
      return [
        c.templateId,
        c.sizedTemplateId,
        c.archivedTemplateId,
        c.hiddenTemplateId,
        c.archivedSizeTemplateId,
      ];
  }
}

function insertInto(table: CatalogueTable): SQL {
  switch (table) {
    case "categories":
      return sql`insert into categories (slug, name) values ('actor-made', 'Actor made')`;
    case "products":
      return sql`
        insert into products (category_id, slug, name, description, product_type)
        values (${c.categoryId}, 'actor-made', 'Actor made', '', 'canvas')`;
    case "product_sizes":
      return sql`
        insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
        values (${c.productId}, 'Actor size', 1, 1, 100)`;
    case "product_templates":
      return sql`
        insert into product_templates (product_id, variant_label, template_image_key, print_area)
        values (${c.productId}, 'Actor template', 'templates/actor.png', '{}'::jsonb)`;
  }
}

function updateOne(table: CatalogueTable): SQL {
  switch (table) {
    case "categories":
      return sql`update categories set name = 'Renamed' where id = ${c.categoryId} returning id`;
    case "products":
      return sql`update products set name = 'Renamed' where id = ${c.productId} returning id`;
    case "product_sizes":
      return sql`update product_sizes set price_usd_cents = 1 where id = ${c.sizeId} returning id`;
    case "product_templates":
      return sql`update product_templates set variant_label = 'Renamed' where id = ${c.templateId} returning id`;
  }
}

/** The column updateOne() targets, read back as text. */
function readBack(table: CatalogueTable): SQL {
  switch (table) {
    case "categories":
      return sql`select name as value from categories where id = ${c.categoryId}`;
    case "products":
      return sql`select name as value from products where id = ${c.productId}`;
    case "product_sizes":
      return sql`select price_usd_cents::text as value from product_sizes where id = ${c.sizeId}`;
    case "product_templates":
      return sql`select variant_label as value from product_templates where id = ${c.templateId}`;
  }
}

/**
 * Reads as the owner inside the same (rolled back) transaction, so it sees
 * any change the statements before it made.
 */
async function ownerReadInTx<T>(tx: TestTx, query: SQL): Promise<T[]> {
  await tx.execute(sql`reset role`);
  return appRows<T>(tx, query);
}

function firstId(table: CatalogueTable): string {
  const [id] = catalogueIds(table);
  if (!id) {
    throw new Error(`no fixture id for ${table}`);
  }
  return id;
}

describe("catalogue schema", () => {
  test("ships the four fixed categories in order", async () => {
    const rows = await ownerRows<{
      id: string;
      slug: string;
      name: string;
      sortOrder: number;
      active: boolean;
    }>(sql`
      select id, slug, name, sort_order as "sortOrder", active from categories
      where slug not like 'catalogue-%' and slug <> 'archived-category'
      order by sort_order
    `);
    expect(rows).toEqual([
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
  });

  test("forces row-level security on the new tables", async () => {
    const rows = await ownerRows<{
      name: string;
      enabled: boolean;
      forced: boolean;
    }>(sql`
      select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in ('categories', 'admin_audit_log')
      order by 1
    `);
    expect(rows).toEqual([
      { name: "admin_audit_log", enabled: true, forced: true },
      { name: "categories", enabled: true, forced: true },
    ]);
  });

  test("defines exactly the planned policies on the new tables", async () => {
    const rows = await ownerRows<{ table: string; policy: string }>(sql`
      select tablename as table, policyname as policy from pg_policies
      where schemaname = 'public' and tablename in ('categories', 'admin_audit_log')
      order by 1, 2
    `);
    expect(rows).toEqual([
      { table: "admin_audit_log", policy: "admin_audit_log_admin_select" },
      { table: "admin_audit_log", policy: "admin_audit_log_insert" },
      { table: "categories", policy: "categories_admin_all" },
      { table: "categories", policy: "categories_staff_select" },
      { table: "categories", policy: "categories_visible_select" },
    ]);
  });

  test.each([
    ["categories", ["INSERT", "SELECT"]],
    ["products", ["INSERT", "SELECT"]],
    ["product_sizes", ["INSERT", "SELECT"]],
    ["product_templates", ["INSERT", "SELECT"]],
    ["admin_audit_log", ["SELECT"]],
  ] as const)(
    "gives mm_app only the planned table privileges on %s",
    async (table, expected) => {
      const [row] = await ownerRows<Record<string, boolean>>(sql`
        select
          has_table_privilege('mm_app', ${`public.${table}`}, 'SELECT') as "SELECT",
          has_table_privilege('mm_app', ${`public.${table}`}, 'INSERT') as "INSERT",
          has_table_privilege('mm_app', ${`public.${table}`}, 'UPDATE') as "UPDATE",
          has_table_privilege('mm_app', ${`public.${table}`}, 'DELETE') as "DELETE",
          has_table_privilege('mm_app', ${`public.${table}`}, 'TRUNCATE') as "TRUNCATE",
          has_table_privilege('mm_app', ${`public.${table}`}, 'REFERENCES') as "REFERENCES",
          has_table_privilege('mm_app', ${`public.${table}`}, 'TRIGGER') as "TRIGGER"
      `);
      const granted = Object.entries(row ?? {})
        .filter(([, allowed]) => allowed)
        .map(([name]) => name)
        .sort();
      expect(granted).toEqual([...expected]);
    },
  );

  test.each([
    [
      "categories",
      ["active", "description", "name", "slug", "sort_order", "updated_at"],
    ],
    [
      "products",
      [
        "active",
        "category_id",
        "compare_at_enabled",
        "description",
        "image_keys",
        "name",
        "product_type",
        "purchase_mode",
        "slug",
        "sort_order",
        "updated_at",
      ],
    ],
    [
      "product_sizes",
      [
        "active",
        "attributes",
        "compare_at_price_usd_cents",
        "height_in",
        "label",
        "price_usd_cents",
        "sort_order",
        "updated_at",
        "width_in",
      ],
    ],
    [
      "product_templates",
      [
        "active",
        "bleed_px",
        "edge_mode",
        "material",
        "print_area",
        "product_size_id",
        "sort_order",
        "template_image_key",
        "thickness_mm",
        "updated_at",
        "variant_label",
      ],
    ],
    ["admin_audit_log", []],
  ] as const)(
    "lets mm_app update only the planned columns of %s",
    async (table, expected) => {
      const rows = await ownerRows<{ name: string }>(sql`
        select column_name as name from information_schema.columns
        where table_schema = 'public' and table_name = ${table}
          and has_column_privilege('mm_app', ${`public.${table}`}, column_name, 'UPDATE')
        order by 1
      `);
      expect(rows.map((row) => row.name)).toEqual([...expected]);
    },
  );

  test("lets mm_app insert only the data columns of admin_audit_log", async () => {
    const rows = await ownerRows<{ name: string }>(sql`
      select column_name as name from information_schema.columns
      where table_schema = 'public' and table_name = 'admin_audit_log'
        and has_column_privilege('mm_app', 'public.admin_audit_log', column_name, 'INSERT')
      order by 1
    `);
    expect(rows.map((row) => row.name)).toEqual([
      "action",
      "actor_role",
      "admin_user_id",
      "changes",
      "entity_id",
      "entity_type",
    ]);
  });

  test("has the planned indexes", async () => {
    const rows = await ownerRows<{ name: string; definition: string }>(sql`
      select indexname as name, indexdef as definition from pg_indexes
      where schemaname = 'public'
        and tablename in ('products', 'product_sizes', 'product_templates', 'admin_audit_log')
    `);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.definition]));
    expect(byName.products_category_sort_idx).toContain(
      "(category_id, sort_order)",
    );
    expect(byName.product_sizes_product_id_id_key).toContain(
      "(product_id, id)",
    );
    expect(byName.product_templates_product_size_variant_key).toMatch(
      /UNIQUE INDEX .*COALESCE\(product_size_id, '00000000-0000-0000-0000-000000000000'::uuid\), variant_label\)/,
    );
    expect(byName.product_templates_product_variant_key).toBeUndefined();
    expect(byName.admin_audit_log_created_at_idx).toContain("(created_at DESC");
    expect(byName.admin_audit_log_entity_idx).toContain(
      "(entity_type, entity_id)",
    );
    expect(byName.admin_audit_log_admin_user_id_idx).toContain(
      "(admin_user_id)",
    );
  });
});

describe("catalogue constraints", () => {
  test("a product must have a category", async () => {
    await expectPgError(
      db.execute(sql`
        insert into products (slug, name, description, product_type)
        values ('no-category', 'No category', '', 'canvas')
      `),
      SQLSTATE.notNullViolation,
    );
  });

  test("a category that still has products cannot be deleted", async () => {
    await expectPgError(
      db.execute(sql`delete from categories where id = ${c.categoryId}`),
      SQLSTATE.foreignKeyViolation,
    );
  });

  test.each([
    [
      "a category slug with capitals",
      sql`insert into categories (slug, name) values ('Bad-Slug', 'Bad slug')`,
    ],
    [
      "a category slug with a trailing hyphen",
      sql`insert into categories (slug, name) values ('bad-', 'Bad slug')`,
    ],
    [
      "a negative category sort order",
      sql`insert into categories (slug, name, sort_order) values ('negative', 'Negative', -1)`,
    ],
  ])("rejects %s", async (_label, statement) => {
    await expectPgError(db.execute(statement), SQLSTATE.checkViolation);
  });

  test.each([0, -1, 1_000_001])(
    "rejects a size price of %i cents",
    async (cents) => {
      await expectPgError(
        db.execute(
          sql`update product_sizes set price_usd_cents = ${cents} where id = ${c.sizeId}`,
        ),
        SQLSTATE.checkViolation,
      );
    },
  );

  test.each([1, 1_000_000])(
    "accepts a size price of %i cents",
    async (cents) => {
      await db.execute(
        sql`update product_sizes set price_usd_cents = ${cents} where id = ${c.sizeId}`,
      );
    },
  );

  // The compare-at price is optional, must be strictly above the price the
  // customer pays, and shares the price's upper bound. Migration 0007.
  describe("compare-at price", () => {
    const setCompareAt = (cents: number | null) =>
      sql`update product_sizes set compare_at_price_usd_cents = ${cents} where id = ${c.sizeId}`;

    test("defaults to null and products default to switched off", async () => {
      const [row] = await ownerRows<{
        compareAt: number | null;
        enabled: boolean;
      }>(sql`
        select s.compare_at_price_usd_cents as "compareAt", p.compare_at_enabled as enabled
        from product_sizes s join products p on p.id = s.product_id
        where s.id = ${c.sizeId}
      `);
      expect(row).toEqual({ compareAt: null, enabled: false });
    });

    test.each([4901, 1_000_000])(
      "accepts %i cents above a 4900 cent price",
      async (cents) => {
        await db.execute(setCompareAt(cents));
      },
    );

    test("accepts null, which clears it", async () => {
      await db.execute(setCompareAt(9800));
      await db.execute(setCompareAt(null));
    });

    test.each([4900, 4899, 0, -1, 1_000_001])(
      "rejects %i cents against a 4900 cent price",
      async (cents) => {
        await expectPgError(
          db.execute(setCompareAt(cents)),
          SQLSTATE.checkViolation,
        );
      },
    );

    test("refuses a price change that would reach the compare-at price", async () => {
      await db.execute(setCompareAt(5900));
      await expectPgError(
        db.execute(
          sql`update product_sizes set price_usd_cents = 5900 where id = ${c.sizeId}`,
        ),
        SQLSTATE.checkViolation,
      );
      await db.execute(
        sql`update product_sizes set price_usd_cents = 5899 where id = ${c.sizeId}`,
      );
    });

    test("refuses an insert whose compare-at is not above its price", async () => {
      await expectPgError(
        db.execute(sql`
          insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents, compare_at_price_usd_cents)
          values (${c.productId}, 'Bad compare-at', 1, 1, 500, 500)
        `),
        SQLSTATE.checkViolation,
      );
    });
  });

  test.each(CATALOGUE_TABLES)(
    "rejects a negative sort order in %s",
    async (table) => {
      await expectPgError(
        db.execute(
          sql`update ${sql.identifier(table)} set sort_order = -1 where id = ${firstId(table)}`,
        ),
        SQLSTATE.checkViolation,
      );
    },
  );

  test("rejects a product slug with underscores", async () => {
    await expectPgError(
      db.execute(
        sql`update products set slug = 'bad_slug' where id = ${c.productId}`,
      ),
      SQLSTATE.checkViolation,
    );
  });

  test("category slugs and names are unique", async () => {
    await expectPgError(
      db.execute(
        sql`insert into categories (slug, name) values ('canvas-wall-art', 'Another')`,
      ),
      SQLSTATE.uniqueViolation,
    );
    await expectPgError(
      db.execute(
        sql`insert into categories (slug, name) values ('another', 'Canvas & Wall Art')`,
      ),
      SQLSTATE.uniqueViolation,
    );
  });

  test("new sizes default to active, sort order 0 and empty attributes", async () => {
    const [row] = await ownerRows<{
      active: boolean;
      sortOrder: number;
      attributes: unknown;
    }>(sql`
      select active, sort_order as "sortOrder", attributes from product_sizes where id = ${c.otherSizeId}
    `);
    expect(row).toEqual({ active: true, sortOrder: 0, attributes: {} });
  });

  test.each([
    ["an array", sql`'["circle"]'::jsonb`],
    ["a string", sql`'"circle"'::jsonb`],
    ["a JSON null", sql`'null'::jsonb`],
  ])("size attributes cannot be %s", async (_label, value) => {
    await expectPgError(
      db.execute(
        sql`update product_sizes set attributes = ${value} where id = ${c.sizeId}`,
      ),
      SQLSTATE.checkViolation,
    );
  });

  test("size attributes cannot be SQL null", async () => {
    await expectPgError(
      db.execute(
        sql`update product_sizes set attributes = null where id = ${c.sizeId}`,
      ),
      SQLSTATE.notNullViolation,
    );
  });

  test("a template label is unique per product and size, with null meaning every size", async () => {
    await expectPgError(
      db.execute(sql`
        insert into product_templates (product_id, variant_label, template_image_key, print_area)
        values (${c.productId}, 'Standard', 'templates/x.png', '{}'::jsonb)
      `),
      SQLSTATE.uniqueViolation,
    );
    await expectPgError(
      db.execute(sql`
        insert into product_templates (product_id, product_size_id, variant_label, template_image_key, print_area)
        values (${c.productId}, ${c.sizeId}, 'Standard', 'templates/x.png', '{}'::jsonb)
      `),
      SQLSTATE.uniqueViolation,
    );
    await db.execute(sql`
      insert into product_templates (product_id, product_size_id, variant_label, template_image_key, print_area)
      values (${c.productId}, ${c.archivedSizeId}, 'Standard', 'templates/x.png', '{}'::jsonb)
    `);
  });
});

describe("a template cannot use another product's size", () => {
  test("on insert", async () => {
    await expectPgError(
      asApp(db, admin(), (tx) =>
        tx.execute(sql`
          insert into product_templates (product_id, product_size_id, variant_label, template_image_key, print_area)
          values (${c.productId}, ${c.otherSizeId}, 'Cross product', 'templates/x.png', '{}'::jsonb)
        `),
      ),
      SQLSTATE.foreignKeyViolation,
    );
  });

  test("on update", async () => {
    await expectPgError(
      asApp(db, admin(), (tx) =>
        tx.execute(sql`
          update product_templates set product_size_id = ${c.otherSizeId}
          where id = ${c.templateId}
        `),
      ),
      SQLSTATE.foreignKeyViolation,
    );
  });

  test("even for the table owner", async () => {
    await expectPgError(
      db.execute(sql`
        update product_templates set product_size_id = ${c.otherSizeId}
        where id = ${c.templateId}
      `),
      SQLSTATE.foreignKeyViolation,
    );
  });

  test("but may use one of its own sizes", async () => {
    const changed = await asApp(db, admin(), (tx) =>
      appRows<{ id: string }>(
        tx,
        sql`update product_templates set product_size_id = ${c.archivedSizeId}
            where id = ${c.templateId} returning id`,
      ),
    );
    expect(changed).toEqual([{ id: c.templateId }]);
  });
});

describe("catalogue visibility", () => {
  test.each(CATALOGUE_TABLES)("no actor sees nothing in %s", async (table) => {
    expect(await visibleIds(null, table, catalogueIds(table))).toEqual([]);
  });

  test.each([
    ["public", publicActor],
    ["guest", guest],
    ["customer", customer],
  ] as const)(
    "%s sees only active rows under active categories",
    async (_label, actor) => {
      const seen = {
        categories: await visibleIds(
          actor(),
          "categories",
          catalogueIds("categories"),
        ),
        products: await visibleIds(
          actor(),
          "products",
          catalogueIds("products"),
        ),
        sizes: await visibleIds(
          actor(),
          "product_sizes",
          catalogueIds("product_sizes"),
        ),
        templates: await visibleIds(
          actor(),
          "product_templates",
          catalogueIds("product_templates"),
        ),
      };
      expect(seen).toEqual({
        categories: [c.categoryId],
        products: [c.productId, c.otherProductId].sort(),
        sizes: [c.sizeId, c.otherSizeId].sort(),
        templates: [c.templateId, c.sizedTemplateId].sort(),
      });
    },
  );

  test.each([
    ["staff", staff],
    ["admin", admin],
    ["system", system],
  ] as const)("%s sees archived rows too", async (_label, actor) => {
    for (const table of CATALOGUE_TABLES) {
      expect(await visibleIds(actor(), table, catalogueIds(table))).toEqual(
        [...catalogueIds(table)].sort(),
      );
    }
  });

  test.each([
    ["public", publicActor],
    ["guest", guest],
    ["customer", customer],
  ] as const)(
    "%s sees no template attached to an archived size",
    async (_label, actor) => {
      expect(
        await visibleIds(actor(), "product_templates", [
          c.archivedSizeTemplateId,
        ]),
      ).toEqual([]);
    },
  );

  test("staff still see a template attached to an archived size", async () => {
    expect(
      await visibleIds(staff(), "product_templates", [
        c.archivedSizeTemplateId,
      ]),
    ).toEqual([c.archivedSizeTemplateId]);
  });

  test("a template on a size that becomes archived disappears from the storefront", async () => {
    const seen = await asApp(db, publicActor(), async (tx) => {
      const before = await appRows<{ id: string }>(
        tx,
        sql`select id from product_templates where id = ${c.sizedTemplateId}`,
      );
      // Archive the size as the owner inside the same transaction.
      await tx.execute(sql`reset role`);
      await tx.execute(
        sql`update product_sizes set active = false where id = ${c.sizeId}`,
      );
      await tx.execute(sql`set local role mm_app`);
      const after = await appRows<{ id: string }>(
        tx,
        sql`select id from product_templates where id = ${c.sizedTemplateId}`,
      );
      return { before, after };
    });
    expect(seen).toEqual({ before: [{ id: c.sizedTemplateId }], after: [] });
  });
});

const NON_ADMIN_ACTORS = [
  ["no actor", noActor],
  ["public", publicActor],
  ["guest", guest],
  ["customer", customer],
  ["staff", staff],
  ["system", system],
] as const;

const writeCases = NON_ADMIN_ACTORS.flatMap(([label, actor]) =>
  CATALOGUE_TABLES.map((table) => [label, table, actor] as const),
);

describe("catalogue writes", () => {
  test.each(writeCases)(
    "%s cannot insert into %s",
    async (_label, table, actor) => {
      await expectPgError(
        asApp(db, actor(), (tx) => tx.execute(insertInto(table))),
        SQLSTATE.insufficientPrivilege,
      );
    },
  );

  test.each(writeCases)("%s cannot update %s", async (_label, table, actor) => {
    const before = await ownerRows<{ value: string }>(readBack(table));
    const result = await asApp(db, actor(), async (tx) => ({
      changed: await appRows<{ id: string }>(tx, updateOne(table)),
      after: await ownerReadInTx<{ value: string }>(tx, readBack(table)),
    }));
    expect(before).toHaveLength(1);
    expect(result).toEqual({ changed: [], after: before });
  });

  test.each(
    [...NON_ADMIN_ACTORS, ["admin", admin] as const].flatMap(([label, actor]) =>
      CATALOGUE_TABLES.map((table) => [label, table, actor] as const),
    ),
  )("%s cannot delete from %s", async (_label, table, actor) => {
    await expectPgError(
      asApp(db, actor(), (tx) =>
        tx.execute(
          sql`delete from ${sql.identifier(table)} where id = ${firstId(table)}`,
        ),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test.each(
    ["anon", "authenticated"].flatMap((role) =>
      [...CATALOGUE_TABLES, "admin_audit_log" as const].flatMap((table) =>
        (["select", "insert", "update", "delete"] as const).map(
          (operation) => [role, operation, table] as const,
        ),
      ),
    ),
  )("Supabase role %s cannot %s %s", async (role, operation, table) => {
    const target = sql.identifier(table);
    const statement = () => {
      switch (operation) {
        case "select":
          return sql`select id from ${target} limit 1`;
        case "insert":
          return table === "admin_audit_log"
            ? auditInsert(s.admin.id, "admin")
            : insertInto(table);
        case "update":
          return sql`update ${target} set id = id where false`;
        case "delete":
          return sql`delete from ${target} where false`;
      }
    };
    await expectPgError(
      db.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local role ${role}`));
        await tx.execute(statement());
      }),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test.each(CATALOGUE_TABLES)("admin can insert into %s", async (table) => {
    await asApp(db, admin(), (tx) => tx.execute(insertInto(table)));
  });

  test("admin can update every granted catalogue column", async () => {
    const changed = await asApp(db, admin(), async (tx) => ({
      categories: await appRows<{ id: string }>(
        tx,
        sql`update categories set slug = 'renamed', name = 'Renamed', description = 'New',
              sort_order = 9, active = false, updated_at = now()
            where id = ${c.archivedCategoryId} returning id`,
      ),
      products: await appRows<{ id: string }>(
        tx,
        sql`update products set category_id = ${c.archivedCategoryId}, slug = 'renamed',
              name = 'Renamed', description = 'New', product_type = 'acrylic',
              image_keys = array['products/x/y.webp'], active = false, sort_order = 3,
              compare_at_enabled = true, updated_at = now()
            where id = ${c.productId} returning id`,
      ),
      sizes: await appRows<{ id: string }>(
        tx,
        sql`update product_sizes set label = 'Renamed', width_in = 11, height_in = 14,
              price_usd_cents = 5900, compare_at_price_usd_cents = 7900, active = false,
              sort_order = 2, attributes = '{"shape":"Circle"}'::jsonb, updated_at = now()
            where id = ${c.sizeId} returning id`,
      ),
      templates: await appRows<{ id: string }>(
        tx,
        sql`update product_templates set product_size_id = ${c.archivedSizeId},
              variant_label = 'Renamed', template_image_key = 'templates/y.png',
              print_area = '{"x":1}'::jsonb, bleed_px = 5, edge_mode = 'wrap',
              thickness_mm = 38, material = 'canvas', active = false, sort_order = 1,
              updated_at = now()
            where id = ${c.templateId} returning id`,
      ),
    }));
    expect(changed).toEqual({
      categories: [{ id: c.archivedCategoryId }],
      products: [{ id: c.productId }],
      sizes: [{ id: c.sizeId }],
      templates: [{ id: c.templateId }],
    });
  });

  test.each([
    ["categories", "id", () => sql`gen_random_uuid()`],
    ["categories", "created_at", () => sql`now()`],
    ["products", "id", () => sql`gen_random_uuid()`],
    ["products", "created_at", () => sql`now()`],
    ["product_sizes", "id", () => sql`gen_random_uuid()`],
    ["product_sizes", "created_at", () => sql`now()`],
    ["product_sizes", "product_id", () => sql`${c.otherProductId}::uuid`],
    ["product_sizes", "currency", () => sql`'USD'`],
    ["product_templates", "id", () => sql`gen_random_uuid()`],
    ["product_templates", "created_at", () => sql`now()`],
    ["product_templates", "product_id", () => sql`${c.otherProductId}::uuid`],
  ] as const)("admin cannot change %s.%s", async (table, column, value) => {
    await expectPgError(
      asApp(db, admin(), (tx) =>
        tx.execute(
          sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = ${value()}
                where id = ${firstId(table)}`,
        ),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });
});

describe("size attributes", () => {
  const newAttributes = { shape: "Circle", pack: "3" };

  test("admin can replace a size's attributes", async () => {
    const changed = await asApp(db, admin(), (tx) =>
      appRows<{ attributes: unknown }>(
        tx,
        sql`update product_sizes set attributes = ${JSON.stringify(newAttributes)}::jsonb
            where id = ${c.sizeId} returning attributes`,
      ),
    );
    expect(changed).toEqual([{ attributes: newAttributes }]);
  });

  test.each([
    ["staff", staff],
    ["public", publicActor],
    ["guest", guest],
    ["customer", customer],
  ] as const)("%s cannot change a size's attributes", async (_label, actor) => {
    const result = await asApp(db, actor(), async (tx) => ({
      changed: await appRows<{ id: string }>(
        tx,
        sql`update product_sizes set attributes = ${JSON.stringify(newAttributes)}::jsonb
            where id = ${c.sizeId} returning id`,
      ),
      after: await ownerReadInTx<{ attributes: unknown }>(
        tx,
        sql`select attributes from product_sizes where id = ${c.sizeId}`,
      ),
    }));
    expect(result).toEqual({ changed: [], after: [{ attributes: {} }] });
  });
});

const auditColumns = sql`(admin_user_id, actor_role, action, entity_type, entity_id, changes)`;
const auditChanges = JSON.stringify({
  priceUsdCents: { from: 4900, to: 5900 },
});

function auditInsert(adminUserId: string, actorRole: "admin" | "staff"): SQL {
  return sql`
    insert into admin_audit_log ${auditColumns}
    values (${adminUserId}, ${actorRole}, 'size.update', 'product_size', ${c.sizeId}, ${auditChanges}::jsonb)
  `;
}

async function auditActions(): Promise<string[]> {
  const rows = await ownerRows<{ action: string }>(
    sql`select action from admin_audit_log order by created_at`,
  );
  return rows.map((row) => row.action);
}

describe("admin audit log", () => {
  test("admin writes entries under their own id and reads them back", async () => {
    const seen = await asApp(db, admin(), async (tx) => {
      await tx.execute(auditInsert(s.admin.id, "admin"));
      return appRows<{ action: string; createdAt: unknown }>(
        tx,
        sql`select action, created_at as "createdAt" from admin_audit_log`,
      );
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.action).toBe("size.update");
  });

  test("insertAdminAuditEntry works for staff, who cannot read entries back", async () => {
    await asApp(db, staff(), (tx) =>
      insertAdminAuditEntry(tx, {
        adminUserId: s.staff.id,
        actorRole: "staff",
        action: "order.update",
        entityType: "order",
        entityId: s.orderA.id,
        changes: { status: { from: "paid", to: "sent_to_canvaschamp" } },
      }),
    );
  });

  // Drizzle lists every column on insert, so the column grant always rejects
  // it. Only insertAdminAuditEntry() may write the log.
  test("drizzle's own insert into admin_audit_log always fails for mm_app", async () => {
    await expectPgError(
      asApp(db, admin(), (tx) =>
        tx.insert(adminAuditLog).values({
          adminUserId: s.admin.id,
          actorRole: "admin",
          action: "size.update",
          entityType: "product_size",
          changes: {},
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("staff write entries under their own id but can never read the log", async () => {
    const seen = await asApp(db, staff(), async (tx) => {
      await tx.execute(auditInsert(s.staff.id, "staff"));
      return appRows<{ count: number }>(
        tx,
        sql`select count(*)::int as count from admin_audit_log`,
      );
    });
    expect(seen).toEqual([{ count: 0 }]);
  });

  test.each([
    ["admin posing as staff", admin, () => auditInsert(s.admin.id, "staff")],
    ["admin using a staff id", admin, () => auditInsert(s.staff.id, "admin")],
    ["staff posing as admin", staff, () => auditInsert(s.staff.id, "admin")],
    [
      "staff using another staff id",
      staff,
      () => auditInsert(s.otherStaff.id, "staff"),
    ],
    ["the system", system, () => auditInsert(s.admin.id, "admin")],
    ["the public", publicActor, () => auditInsert(s.admin.id, "admin")],
    ["a guest", guest, () => auditInsert(s.admin.id, "admin")],
    ["a customer", customer, () => auditInsert(s.admin.id, "admin")],
    ["no actor", noActor, () => auditInsert(s.admin.id, "admin")],
  ] as const)("refuses entries from %s", async (_label, actor, statement) => {
    await expectPgError(
      asApp(db, actor(), (tx) => tx.execute(statement())),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test.each([
    [
      "id",
      () => sql`
        insert into admin_audit_log (id, admin_user_id, actor_role, action, entity_type, changes)
        values (gen_random_uuid(), ${s.admin.id}, 'admin', 'size.update', 'product_size', '{}'::jsonb)`,
    ],
    [
      "created_at",
      () => sql`
        insert into admin_audit_log (created_at, admin_user_id, actor_role, action, entity_type, changes)
        values (now() - interval '1 year', ${s.admin.id}, 'admin', 'size.update', 'product_size', '{}'::jsonb)`,
    ],
  ] as const)("cannot supply %s on insert", async (_column, statement) => {
    await expectPgError(
      asApp(db, admin(), (tx) => tx.execute(statement())),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test.each([
    ["admin", admin],
    ["staff", staff],
    ["system", system],
  ] as const)("%s cannot update or delete entries", async (_label, actor) => {
    await db.execute(auditInsert(s.admin.id, "admin"));
    await expectPgError(
      asApp(db, actor(), (tx) =>
        tx.execute(sql`update admin_audit_log set action = 'size.create'`),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    await expectPgError(
      asApp(db, actor(), (tx) => tx.execute(sql`delete from admin_audit_log`)),
      SQLSTATE.insufficientPrivilege,
    );
    expect(await auditActions()).toEqual(["size.update"]);
  });

  test.each([
    ["no actor", noActor],
    ["public", publicActor],
    ["guest", guest],
    ["customer", customer],
    ["system", system],
  ] as const)("%s cannot read the log", async (_label, actor) => {
    await db.execute(auditInsert(s.admin.id, "admin"));
    const seen = await asApp(db, actor(), (tx) =>
      appRows<{ id: string }>(tx, sql`select id from admin_audit_log`),
    );
    expect(seen).toEqual([]);
  });

  test.each([
    [
      "set session_replication_role",
      sql`set local session_replication_role = replica`,
    ],
    [
      "disable the trigger",
      sql`alter table admin_audit_log disable trigger admin_audit_log_append_only`,
    ],
    [
      "drop the trigger",
      sql`drop trigger admin_audit_log_append_only on admin_audit_log`,
    ],
  ])("mm_app cannot %s", async (_label, statement) => {
    await expectPgError(
      asApp(db, admin(), (tx) => tx.execute(statement)),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("the table owner cannot update or delete entries either", async () => {
    await db.execute(auditInsert(s.admin.id, "admin"));
    await expectPgError(
      db.execute(sql`update admin_audit_log set action = 'size.create'`),
      RAISE_EXCEPTION,
    );
    await expectPgError(
      db.execute(sql`delete from admin_audit_log`),
      RAISE_EXCEPTION,
    );
    expect(await auditActions()).toEqual(["size.update"]);
  });

  test.each([
    [
      "MERGE ... DELETE",
      sql`merge into admin_audit_log a using (select id from admin_audit_log) s
          on a.id = s.id when matched then delete`,
    ],
    [
      "MERGE ... UPDATE",
      sql`merge into admin_audit_log a using (select id from admin_audit_log) s
          on a.id = s.id when matched then update set action = 'size.create'`,
    ],
    [
      "INSERT ... ON CONFLICT DO UPDATE",
      sql`insert into admin_audit_log (id, admin_user_id, actor_role, action, entity_type, changes)
          select id, admin_user_id, actor_role, 'size.create', entity_type, changes from admin_audit_log
          on conflict (id) do update set action = excluded.action`,
    ],
  ])("the owner's %s is refused by the trigger", async (_label, statement) => {
    await db.execute(auditInsert(s.admin.id, "admin"));
    await expectPgError(db.execute(statement), RAISE_EXCEPTION);
    expect(await auditActions()).toEqual(["size.update"]);
  });

  test("the owner's trigger fires even when no row matches", async () => {
    await expectPgError(
      db.execute(sql`delete from admin_audit_log where id = gen_random_uuid()`),
      RAISE_EXCEPTION,
    );
  });

  test.each([
    [
      "an action without a dot",
      sql`'size_update'`,
      sql`'product_size'`,
      sql`'{}'::jsonb`,
    ],
    [
      "an action with capitals",
      sql`'Size.update'`,
      sql`'product_size'`,
      sql`'{}'::jsonb`,
    ],
    [
      "an entity type with a dot",
      sql`'size.update'`,
      sql`'product.size'`,
      sql`'{}'::jsonb`,
    ],
    [
      "changes that are not an object",
      sql`'size.update'`,
      sql`'product_size'`,
      sql`'[]'::jsonb`,
    ],
    [
      "changes larger than 16 KiB",
      sql`'size.update'`,
      sql`'product_size'`,
      sql`jsonb_build_object('blob', (select string_agg(md5(i::text), '') from generate_series(1, 600) as i))`,
    ],
  ])("rejects %s", async (_label, action, entityType, changes) => {
    await expectPgError(
      db.execute(sql`
        insert into admin_audit_log (admin_user_id, actor_role, action, entity_type, changes)
        values (${s.admin.id}, 'admin', ${action}, ${entityType}, ${changes})
      `),
      SQLSTATE.checkViolation,
    );
  });

  test("an admin user with audit entries cannot be deleted", async () => {
    await db.execute(auditInsert(s.admin.id, "admin"));
    await expectPgError(
      db.execute(sql`delete from admin_users where id = ${s.admin.id}`),
      SQLSTATE.foreignKeyViolation,
    );
  });
});
