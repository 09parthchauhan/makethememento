import { describe, expect, test } from "vitest";

import { CATALOGUE_COLUMNS, parseCatalogueCsv } from "./parse";

const header = CATALOGUE_COLUMNS.join(",");
const good =
  'p-one,Product One,personalized-gifts,buy,crystal,"Round, 3"" x 4""",4,3.5,1000,2000,"{""a"":""b""}",1';

function parse(...lines: string[]) {
  return parseCatalogueCsv([header, ...lines].join("\n") + "\n");
}

describe("parseCatalogueCsv", () => {
  test("has the agreed column order", () => {
    expect(CATALOGUE_COLUMNS).toEqual([
      "product_slug",
      "product_name",
      "category_slug",
      "purchase_mode",
      "product_type_hint",
      "size_label",
      "height_in",
      "width_in",
      "price_cents",
      "compare_at_price_cents",
      "attributes_json",
      "sort_order",
    ]);
  });

  test("reads one buy row with quotes, commas and integer cents", () => {
    const { rows, issues } = parse(good);
    expect(issues).toEqual([]);
    expect(rows).toEqual([
      {
        rowNumber: 2,
        productSlug: "p-one",
        productName: "Product One",
        categorySlug: "personalized-gifts",
        purchaseMode: "buy",
        productType: "crystal",
        sizeLabel: 'Round, 3" x 4"',
        heightIn: 4,
        widthIn: 3.5,
        priceCents: 1000,
        compareAtCents: 2000,
        attributes: { a: "b" },
        sortOrder: 1,
      },
    ]);
  });

  test("an empty compare-at price is null and unicode survives", () => {
    const { rows, issues } = parse(
      'p-one,Café ☕,personalized-gifts,buy,crystal,Round · 3,4,3,1000,,{},2',
    );
    expect(issues).toEqual([]);
    expect(rows[0]?.compareAtCents).toBeNull();
    expect(rows[0]?.productName).toBe("Café ☕");
  });

  test("a quote row has no size and no price", () => {
    const { rows, issues } = parse(
      "statues,Statues,personalized-gifts,quote,sculpture,,,,,,{},1",
    );
    expect(issues).toEqual([]);
    expect(rows[0]).toMatchObject({
      purchaseMode: "quote",
      sizeLabel: null,
      heightIn: null,
      widthIn: null,
      priceCents: null,
      compareAtCents: null,
      attributes: {},
    });
  });

  test("rejects a wrong header", () => {
    const result = parseCatalogueCsv("a,b\n1,2\n");
    expect(result.rows).toEqual([]);
    expect(result.issues[0]?.row).toBe(1);
  });

  test("rejects bad JSON, non-object JSON and a wrong column count with row numbers", () => {
    const good2 = good.replace('"{""a"":""b""}"', "{nope");
    const { issues } = parse(
      good2,
      good.replace('"{""a"":""b""}"', '"[1]"'),
      "p-one,only,three",
    );
    expect(issues.map((issue) => issue.row)).toEqual([2, 3, 4]);
  });

  test.each([
    ["price_cents", "12.5"],
    ["price_cents", "1e3"],
    ["price_cents", "-5"],
    ["price_cents", " 5"],
    ["price_cents", "5000000000000000000"],
    ["compare_at_price_cents", "20.00"],
    ["height_in", "0"],
    ["height_in", "-1"],
    ["height_in", "abc"],
    ["width_in", ""],
    ["sort_order", "1.5"],
    ["purchase_mode", "rent"],
  ])("rejects %s = %j", (column, value) => {
    const clean = [
      "p-one",
      "Product One",
      "personalized-gifts",
      "buy",
      "crystal",
      "Label",
      "4",
      "3",
      "1000",
      "2000",
      "{}",
      "1",
    ];
    clean[CATALOGUE_COLUMNS.indexOf(column as never)] = value;
    const { issues } = parse(clean.join(","));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.row).toBe(2);
  });

  test("a buy row without a label, dimensions or price is refused; a quote row with a price is refused", () => {
    expect(
      parse("p,P,personalized-gifts,buy,crystal,,,,,,{},1").issues.length,
    ).toBeGreaterThan(0);
    expect(
      parse("s,S,personalized-gifts,quote,sculpture,,,,500,,{},1").issues,
    ).toHaveLength(1);
    expect(
      parse("s,S,personalized-gifts,quote,sculpture,Big,,,,,{},1").issues,
    ).toHaveLength(1);
  });

  test("never echoes cell values in issue messages", () => {
    const { issues } = parse(
      "p-one,SECRETNAME,personalized-gifts,buy,crystal,L,4,3,SECRETPRICE,,{},1",
    );
    expect(JSON.stringify(issues)).not.toContain("SECRET");
  });
});
