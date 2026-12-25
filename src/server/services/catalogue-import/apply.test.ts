import { describe, expect, test, vi } from "vitest";

import { applyPlan, ImportApplyError, type ImportServices } from "./apply";
import { CATALOGUE_COLUMNS } from "./parse";
import { buildPlan, type CatalogueState } from "./plan";
import { loadCatalogue } from "./validate";

const header = CATALOGUE_COLUMNS.join(",");
const row = (slug: string, label: string, price: number) =>
  `${slug},Name ${slug},personalized-gifts,buy,crystal,${label},4,3,${price},,{},1`;
const plan = (state: CatalogueState | null, ...lines: string[]) => {
  const { products, issues } = loadCatalogue(
    [header, ...lines].join("\n") + "\n",
  );
  expect(issues).toEqual([]);
  return buildPlan(products, state);
};
const services = (): ImportServices => ({
  createProduct: vi.fn(async () => ({ id: "p-new" })),
  createSize: vi.fn(async () => ({})),
  updateSize: vi.fn(async () => ({})),
  recordImport: vi.fn(async () => {}),
});

describe("applyPlan", () => {
  test("creates each product, then its sizes in CSV order, then records the import", async () => {
    const s = services();
    const counts = await applyPlan(
      plan(null, row("a", "S", 100), row("a", "M", 200), row("b", "S", 300)),
      s,
    );
    expect(counts).toEqual({
      productsCreated: 2,
      productsExisting: 0,
      sizesCreated: 3,
      sizesUpdated: 0,
      sizesUnchanged: 0,
    });
    expect(s.createProduct).toHaveBeenCalledTimes(2);
    expect(s.createSize).toHaveBeenCalledTimes(3);
    expect(s.recordImport).toHaveBeenCalledWith("p-new", {
      productCreated: true,
      sizesCreated: 2,
      sizesUpdated: 0,
    });
  });

  test("an up-to-date catalogue makes no service call at all", async () => {
    const s = services();
    const state: CatalogueState = {
      categories: new Map([["personalized-gifts", "c1"]]),
      products: new Map([
        [
          "a",
          {
            id: "p1",
            purchaseMode: "buy",
            sizes: [
              {
                id: "s1",
                label: "S",
                widthIn: 3,
                heightIn: 4,
                priceUsdCents: 100,
                compareAtPriceUsdCents: null,
                attributes: {},
                sortOrder: 1,
                active: true,
                updatedAt: "2026-01-01T00:00:00.000Z",
              },
            ],
          },
        ],
      ]),
    };
    const counts = await applyPlan(plan(state, row("a", "S", 100)), s);
    expect(counts).toMatchObject({ productsExisting: 1, sizesUnchanged: 1 });
    for (const fn of Object.values(s)) expect(fn).not.toHaveBeenCalled();
  });

  test("a failure stops the run with only the product slug and row number", async () => {
    const s = services();
    vi.mocked(s.createSize)
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(
        Object.assign(new Error("secret detail postgres://u:p@h/db"), {
          name: "AdminCatalogError",
          code: "rule_violation",
        }),
      );
    const error = await applyPlan(
      plan(null, row("a", "S", 100), row("a", "M", 200), row("b", "S", 300)),
      s,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ImportApplyError);
    const failure = error as ImportApplyError;
    expect(failure.productSlug).toBe("a");
    expect(failure.rowNumber).toBe(3);
    expect(failure.message).toBe(
      'Import stopped at product "a", row 3 (rule_violation).',
    );
    expect(failure.message).not.toContain("secret");
    expect(failure.counts.sizesCreated).toBe(1);
    expect(s.createProduct).toHaveBeenCalledTimes(1);
  });

  test("an unexpected error is reported without its message", async () => {
    const s = services();
    vi.mocked(s.createProduct).mockRejectedValueOnce(
      new Error("password=hunter2"),
    );
    const error = (await applyPlan(plan(null, row("a", "S", 100)), s).catch(
      (caught: unknown) => caught,
    )) as ImportApplyError;
    expect(error.message).toBe('Import stopped at product "a", row 2.');
  });

  test("refuses to write a plan that has issues", async () => {
    const bad = plan(null, row("a", "S", 100));
    bad.issues.push({ row: 2, message: "x" });
    await expect(applyPlan(bad, services())).rejects.toThrow();
  });
});
