import { describe, expect, test } from "vitest";

import { CATALOGUE_COLUMNS } from "./parse";
import { loadCatalogue } from "./validate";

const header = CATALOGUE_COLUMNS.join(",");
const buy = (
  slug: string,
  label: string,
  price: string,
  extra: {
    compare?: string;
    category?: string;
    attrs?: string;
    name?: string;
    type?: string;
  } = {},
) =>
  [
    slug,
    extra.name ?? "Name " + slug,
    extra.category ?? "personalized-gifts",
    "buy",
    extra.type ?? "crystal",
    label,
    "4",
    "3",
    price,
    extra.compare ?? "",
    extra.attrs ?? "{}",
    "1",
  ].join(",");
const load = (...lines: string[]) =>
  loadCatalogue([header, ...lines].join("\n") + "\n");

describe("loadCatalogue", () => {
  test("groups rows into products with admin-validated create inputs", () => {
    const { products, issues } = load(
      buy("a-one", "S", "100"),
      buy("a-one", "M", "200", { compare: "300" }),
      "q-one,Q,home-lifestyle,quote,sculpture,,,,,,{},1",
    );
    expect(issues).toEqual([]);
    expect(products.map((p) => [p.slug, p.sizes.length])).toEqual([
      ["a-one", 2],
      ["q-one", 0],
    ]);
    expect(products[0]?.create).toMatchObject({
      slug: "a-one",
      description: "",
      purchaseMode: "buy",
    });
    expect(products[0]?.sizes[1]?.create).toMatchObject({
      label: "M",
      priceUsdCents: 200,
      compareAtPriceUsdCents: 300,
      active: true,
    });
  });

  test("accepts unicode labels and attribute values", () => {
    const { issues } = load(
      buy("a-one", "Round · 3\u201D", "100", {
        attrs: '"{""shape"":""Café""}"',
      }),
    );
    expect(issues).toEqual([]);
  });

  test("refuses duplicate labels within a product, naming both rows", () => {
    const { issues } = load(buy("a-one", "S", "100"), buy("a-one", "S", "200"));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.row).toBe(3);
    expect(issues[0]?.message).toContain("row 2");
  });

  test("allows the same label in different products", () => {
    expect(
      load(buy("a-one", "S", "100"), buy("b-one", "S", "100")).issues,
    ).toEqual([]);
  });

  test("refuses a category that is not one of the four fixed slugs", () => {
    const { issues } = load(buy("a-one", "S", "100", { category: "nope" }));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.row).toBe(2);
  });

  test("refuses compare-at that is not above the price", () => {
    expect(load(buy("a", "S", "100", { compare: "100" })).issues).toHaveLength(
      1,
    );
    expect(load(buy("a", "S", "100", { compare: "99" })).issues).toHaveLength(
      1,
    );
    expect(load(buy("a", "S", "100", { compare: "101" })).issues).toEqual([]);
  });

  test("refuses rows the admin validators refuse", () => {
    expect(load(buy("A_Bad", "S", "100")).issues.length).toBeGreaterThan(0);
    expect(load(buy("a", "S<b>", "100")).issues).toHaveLength(1);
    expect(load(buy("a", "S", "0")).issues).toHaveLength(1);
    expect(load(buy("a", "S", "1000001")).issues).toHaveLength(1);
    expect(
      load(buy("a", "S", "100", { type: "Bad Type" })).issues.length,
    ).toBeGreaterThan(0);
    expect(
      load(buy("a", "S", "100", { attrs: '"{""x"":1}"' })).issues,
    ).toHaveLength(1);
    expect(
      load(buy("a", "S", "100", { attrs: '"{""Bad"":""x""}"' })).issues,
    ).toHaveLength(1);
  });

  test("refuses rows of one product that disagree, and quote products with sizes or two rows", () => {
    expect(
      load(buy("a", "S", "100"), buy("a", "M", "100", { name: "Other" }))
        .issues,
    ).toHaveLength(1);
    expect(
      load(
        "q,Q,home-lifestyle,quote,sculpture,,,,,,{},1",
        "q,Q,home-lifestyle,quote,sculpture,,,,,,{},2",
      ).issues,
    ).toHaveLength(1);
    expect(
      load(
        buy("a", "S", "100"),
        "a,Name a,personalized-gifts,quote,crystal,,,,,,{},2",
      ).issues.length,
    ).toBeGreaterThan(0);
  });

  test("a product slug of constructor or __proto__ is handled as data", () => {
    const { products } = load(buy("constructor", "S", "100"));
    expect(products).toHaveLength(1);
  });
});
