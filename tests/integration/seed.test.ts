import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { sql } from "drizzle-orm";
import { afterAll, describe, expect, test } from "vitest";

import { connectAsOwner } from "./db";
import { requireTestDatabaseUrl } from "./database-url";
import { FIXED_CATEGORIES } from "./fixtures";

// Runs the real seed script against the rebuilt *_test database.
const { db, close } = connectAsOwner();
afterAll(close);

const script = resolve(process.cwd(), "scripts/seed-dev.ts");

function runSeed(databaseUrl: string) {
  return spawnSync(process.execPath, [script], {
    env: {
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      NEXT_TELEMETRY_DISABLED: "1",
    },
    encoding: "utf8",
    timeout: 60_000,
  });
}

describe("development seed script", () => {
  test("inserts sample products in every category with sizes and templates, twice safely", async () => {
    const url = requireTestDatabaseUrl();
    const password = new URL(url).password;

    for (const attempt of ["first run", "second run"]) {
      const result = runSeed(url);
      const output = `${result.stdout}\n${result.stderr}`;
      expect(result.status, `${attempt}: ${output}`).toBe(0);
      if (password) {
        expect(output).not.toContain(password);
      }
    }

    const products = (await db.execute(sql`
      select slug, active from products where slug in ('classic-canvas', 'clear-acrylic') order by slug
    `)) as unknown as { slug: string; active: boolean }[];
    expect(products).toEqual([
      { slug: "classic-canvas", active: true },
      { slug: "clear-acrylic", active: true },
    ]);

    const sizes = (await db.execute(sql`
      select p.slug, s.label, s.price_usd_cents as "priceUsdCents", s.currency
      from product_sizes s join products p on p.id = s.product_id
      where p.slug in ('classic-canvas', 'clear-acrylic')
      order by p.slug, s.label
    `)) as unknown as {
      slug: string;
      label: string;
      priceUsdCents: number;
      currency: string;
    }[];
    expect(sizes).toEqual([
      {
        slug: "classic-canvas",
        label: "12 x 16 in",
        priceUsdCents: 4900,
        currency: "USD",
      },
      {
        slug: "classic-canvas",
        label: "16 x 20 in",
        priceUsdCents: 6900,
        currency: "USD",
      },
      {
        slug: "clear-acrylic",
        label: "8 x 8 in",
        priceUsdCents: 2900,
        currency: "USD",
      },
    ]);

    const templates = (await db.execute(sql`
      select p.slug, t.variant_label as "variantLabel", t.material
      from product_templates t join products p on p.id = t.product_id
      where p.slug in ('classic-canvas', 'clear-acrylic')
      order by p.slug
    `)) as unknown as {
      slug: string;
      variantLabel: string;
      material: string;
    }[];
    expect(templates).toEqual([
      {
        slug: "classic-canvas",
        variantLabel: "Wall canvas",
        material: "canvas",
      },
      { slug: "clear-acrylic", variantLabel: "Standard", material: "acrylic" },
    ]);

    const seeded = (await db.execute(sql`
      select p.slug, c.slug as category from products p join categories c on c.id = p.category_id
      where p.id::text like 'c0a00000-%' order by p.slug
    `)) as unknown as { slug: string; category: string }[];
    expect(seeded).toEqual([
      { slug: "classic-canvas", category: "canvas-wall-art" },
      { slug: "clear-acrylic", category: "canvas-wall-art" },
      { slug: "sample-mug", category: "home-lifestyle" },
      { slug: "sample-poster", category: "posters-framed-prints" },
      { slug: "sample-puzzle", category: "personalized-gifts" },
      { slug: "sample-statue", category: "personalized-gifts" },
    ]);

    const modes = (await db.execute(sql`
      select slug, purchase_mode as "purchaseMode" from products
      where id::text like 'c0a00000-%' order by slug
    `)) as unknown as { slug: string; purchaseMode: string }[];
    expect(
      modes.filter((row) => row.purchaseMode !== "buy").map((row) => row.slug),
    ).toEqual(["sample-statue"]);

    const statue = (await db.execute(sql`
      select p.id, p.active, p.product_type as "productType", p.image_keys as "imageKeys",
        (select count(*)::int from product_sizes s where s.product_id = p.id) as "sizeCount"
      from products p where p.slug = 'sample-statue'
    `)) as unknown as {
      id: string;
      active: boolean;
      productType: string;
      imageKeys: string[];
      sizeCount: number;
    }[];
    expect(statue).toHaveLength(1);
    const [row] = statue;
    expect(row).toMatchObject({
      active: true,
      productType: "statue",
      sizeCount: 0,
    });
    expect(row?.imageKeys).toHaveLength(1);
    expect(row?.imageKeys[0]).toMatch(
      new RegExp(
        `^products/${row?.id ?? "missing"}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.webp$`,
      ),
    );

    // Other test files may leave their own categories behind; check the
    // four launch categories the migration ships.
    const fixedSlugs = sql.join(
      FIXED_CATEGORIES.map((category) => sql`${category.slug}`),
      sql`, `,
    );
    const emptyCategories = (await db.execute(sql`
      select c.slug from categories c
      where c.slug in (${fixedSlugs})
        and not exists (select 1 from products p where p.category_id = c.id)
    `)) as unknown as { slug: string }[];
    expect(emptyCategories).toEqual([]);

    const puzzleSizes = (await db.execute(sql`
      select s.attributes from product_sizes s join products p on p.id = s.product_id
      where p.slug = 'sample-puzzle'
    `)) as unknown as { attributes: unknown }[];
    expect(puzzleSizes).toEqual([{ attributes: { pieces: "252" } }]);
  }, 120_000);
});
