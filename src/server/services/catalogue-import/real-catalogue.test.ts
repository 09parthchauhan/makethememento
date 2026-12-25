import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, test } from "vitest";

import {
  adminProductCreateSchema,
  adminSizeCreateSchema,
} from "@/server/validators/catalog";

import { parseCatalogueCsv } from "./parse";
import { buildPlan } from "./plan";
import { loadCatalogue } from "./validate";

const text = readFileSync(
  resolve(process.cwd(), "data/catalogue/launch-catalogue-part1.csv"),
  "utf8",
);

describe("launch-catalogue-part1.csv", () => {
  test("every row passes the admin validators", () => {
    const { rows, issues } = parseCatalogueCsv(text);
    expect(issues).toEqual([]);
    expect(rows).toHaveLength(359);
    for (const row of rows) {
      const category = "00000000-0000-4000-8000-000000000000";
      const product = adminProductCreateSchema.safeParse({
        categoryId: category,
        slug: row.productSlug,
        name: row.productName,
        description: "",
        productType: row.productType,
        purchaseMode: row.purchaseMode,
      });
      expect(product.success, `row ${row.rowNumber} product`).toBe(true);
      if (row.purchaseMode === "buy") {
        const size = adminSizeCreateSchema.safeParse({
          label: row.sizeLabel,
          widthIn: row.widthIn,
          heightIn: row.heightIn,
          priceUsdCents: row.priceCents,
          compareAtPriceUsdCents: row.compareAtCents,
          sortOrder: row.sortOrder,
          attributes: row.attributes,
          active: true,
        });
        expect(size.success, `row ${row.rowNumber} size`).toBe(true);
        if (row.compareAtCents !== null && row.priceCents !== null) {
          expect(row.compareAtCents).toBeGreaterThan(row.priceCents);
        }
      }
    }
  });

  test("loads as 15 products, 357 sizes and 2 quote products without sizes", () => {
    const { products, issues } = loadCatalogue(text);
    expect(issues).toEqual([]);
    expect(products).toHaveLength(15);
    expect(products.reduce((sum, p) => sum + p.sizes.length, 0)).toBe(357);
    const quote = products.filter((p) => p.purchaseMode === "quote");
    expect(quote.map((p) => p.slug).sort()).toEqual(["sculptures", "statues"]);
    expect(quote.every((p) => p.sizes.length === 0)).toBe(true);
  });

  test("a dry-run plan creates everything", () => {
    const { products } = loadCatalogue(text);
    expect(buildPlan(products, null).totals).toEqual({
      productsToCreate: 15,
      productsExisting: 0,
      sizesToCreate: 357,
      sizesToUpdate: 0,
      sizesUnchanged: 0,
    });
  });
});
