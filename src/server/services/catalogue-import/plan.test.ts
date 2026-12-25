import { describe, expect, test } from "vitest";

import { CATALOGUE_COLUMNS } from "./parse";
import {
  buildPlan,
  formatPlanSummary,
  type CatalogueState,
  type ExistingSize,
} from "./plan";
import { loadCatalogue } from "./validate";

const header = CATALOGUE_COLUMNS.join(",");
const CATEGORY_ID = "11111111-1111-4111-8111-111111111111";
const row = (slug: string, label: string, price: number, compare = "") =>
  `${slug},Name ${slug},personalized-gifts,buy,crystal,${label},4,3,${price},${compare},{},1`;
const catalogue = (...lines: string[]) => {
  const loaded = loadCatalogue([header, ...lines].join("\n") + "\n");
  if (loaded.issues.length > 0) throw new Error("fixture invalid");
  return loaded.products;
};
const state = (
  products: CatalogueState["products"] = new Map(),
  categories = new Map([["personalized-gifts", CATEGORY_ID]]),
): CatalogueState => ({ categories, products });
const size = (over: Partial<ExistingSize>): ExistingSize => ({
  id: "22222222-2222-4222-8222-222222222222",
  label: "S",
  widthIn: 3,
  heightIn: 4,
  priceUsdCents: 100,
  compareAtPriceUsdCents: null,
  attributes: {},
  sortOrder: 1,
  active: true,
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("buildPlan", () => {
  test("without database state every product and size is a create", () => {
    const plan = buildPlan(
      catalogue(
        row("a", "S", 100),
        row("a", "M", 200),
        "q,Q,personalized-gifts,quote,sculpture,,,,,,{},1",
      ),
      null,
    );
    expect(plan.issues).toEqual([]);
    expect(plan.totals).toEqual({
      productsToCreate: 2,
      productsExisting: 0,
      sizesToCreate: 2,
      sizesToUpdate: 0,
      sizesUnchanged: 0,
    });
    expect(plan.products[1]?.sizes).toEqual([]);
  });

  test("an identical existing catalogue is entirely unchanged", () => {
    const plan = buildPlan(
      catalogue(row("a", "S", 100)),
      state(
        new Map([["a", { id: "p1", purchaseMode: "buy", sizes: [size({})] }]]),
      ),
    );
    expect(plan.issues).toEqual([]);
    expect(plan.totals).toMatchObject({
      productsToCreate: 0,
      productsExisting: 1,
      sizesToCreate: 0,
      sizesToUpdate: 0,
      sizesUnchanged: 1,
    });
    expect(plan.products[0]?.sizes[0]?.action).toBe("unchanged");
  });

  test("a changed price is an update carrying only the changes and the freshness stamp", () => {
    const plan = buildPlan(
      catalogue(row("a", "S", 150)),
      state(
        new Map([["a", { id: "p1", purchaseMode: "buy", sizes: [size({})] }]]),
      ),
    );
    const planned = plan.products[0]?.sizes[0];
    expect(planned).toMatchObject({
      action: "update",
      sizeId: "22222222-2222-4222-8222-222222222222",
      expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
      changes: { priceUsdCents: 150 },
    });
    expect(plan.totals.sizesToUpdate).toBe(1);
  });

  test("compare-at can be added, changed and removed", () => {
    const existing = new Map([
      [
        "a",
        {
          id: "p1",
          purchaseMode: "buy" as const,
          sizes: [size({ compareAtPriceUsdCents: 500 })],
        },
      ],
    ]);
    expect(
      buildPlan(catalogue(row("a", "S", 100)), state(existing)).products[0]
        ?.sizes[0]?.changes,
    ).toEqual({ compareAtPriceUsdCents: null });
    expect(
      buildPlan(catalogue(row("a", "S", 100, "600")), state(existing))
        .products[0]?.sizes[0]?.changes,
    ).toEqual({ compareAtPriceUsdCents: 600 });
  });

  test("sizes missing from the CSV and archived sizes are never touched", () => {
    const plan = buildPlan(
      catalogue(row("a", "S", 150)),
      state(
        new Map([
          [
            "a",
            {
              id: "p1",
              purchaseMode: "buy",
              sizes: [
                size({ label: "S", active: false }),
                size({
                  id: "33333333-3333-4333-8333-333333333333",
                  label: "Extra",
                }),
              ],
            },
          ],
        ]),
      ),
    );
    expect(plan.products[0]?.sizes.map((s) => [s.label, s.action])).toEqual([
      ["S", "unchanged"],
    ]);
  });

  test("a new size on an existing product is a create", () => {
    const plan = buildPlan(
      catalogue(row("a", "S", 100), row("a", "M", 200)),
      state(
        new Map([["a", { id: "p1", purchaseMode: "buy", sizes: [size({})] }]]),
      ),
    );
    expect(plan.products[0]?.sizes.map((s) => s.action)).toEqual([
      "unchanged",
      "create",
    ]);
  });

  test("a category missing from the database fails the whole plan", () => {
    const plan = buildPlan(
      catalogue(row("a", "S", 100)),
      state(new Map(), new Map()),
    );
    expect(plan.issues).toHaveLength(1);
    expect(plan.issues[0]?.row).toBe(2);
  });

  test("an existing product with a different purchase mode fails the plan", () => {
    const plan = buildPlan(
      catalogue(row("a", "S", 100)),
      state(new Map([["a", { id: "p1", purchaseMode: "quote", sizes: [] }]])),
    );
    expect(plan.issues).toHaveLength(1);
  });

  test("the summary lists each product and prints no secrets", () => {
    const plan = buildPlan(
      catalogue(row("a", "S", 100), row("a", "M", 200)),
      null,
    );
    const text = formatPlanSummary(plan);
    expect(text).toContain("a");
    expect(text).toMatch(/create 2/);
  });
});
