import { describe, expect, test } from "vitest";

import { adminSizeCreateSchema, adminSizePatchSchema } from "./catalog";

const stamp = "2026-01-02T03:04:05.678Z";
const base = {
  label: "12 x 16 in",
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 4900,
};
const create = (fields: Record<string, unknown>) =>
  adminSizeCreateSchema.safeParse({ ...base, ...fields }).success;
const patch = (fields: Record<string, unknown>) =>
  adminSizePatchSchema.safeParse({ expectedUpdatedAt: stamp, ...fields })
    .success;

describe("adminSizeCreateSchema", () => {
  test("accepts a minimal and a full size", () => {
    expect(create({})).toBe(true);
    expect(
      create({
        sortOrder: 3,
        active: false,
        attributes: { shape: "Circle", pack_3: "3" },
      }),
    ).toBe(true);
  });

  test.each([1, 1_000_000])("accepts a price of %i cents", (priceUsdCents) => {
    expect(create({ priceUsdCents })).toBe(true);
  });

  test.each([0, 1_000_001, 12.5, "100", null, -5])(
    "rejects a price of %j",
    (priceUsdCents) => {
      expect(create({ priceUsdCents })).toBe(false);
    },
  );

  test("rejects a missing price, label or dimension", () => {
    for (const key of ["priceUsdCents", "label", "widthIn", "heightIn"]) {
      const { [key]: _omitted, ...rest } = base as Record<string, unknown>;
      void _omitted;
      expect(adminSizeCreateSchema.safeParse(rest).success).toBe(false);
    }
  });

  test.each(["currency", "id", "productId", "createdAt", "updatedAt"])(
    "rejects the unknown key %s",
    (key) => {
      expect(create({ [key]: "USD" })).toBe(false);
    },
  );

  test.each([
    ["widthIn", 0],
    ["widthIn", 10000],
    ["widthIn", 1.234],
    ["widthIn", -1],
    ["heightIn", 0],
    ["heightIn", 10000],
    ["heightIn", 1.234],
    ["label", ""],
    ["label", "x".repeat(121)],
    ["label", "a\nb"],
    ["label", "a<b"],
    ["label", "a\u202eb"],
    ["sortOrder", 10001],
    ["sortOrder", -1],
    ["active", "yes"],
  ])("rejects %s = %j", (key, value) => {
    expect(create({ [key]: value })).toBe(false);
  });

  test("accepts the dimension limits", () => {
    expect(create({ widthIn: 9999.99, heightIn: 0.01 })).toBe(true);
    expect(create({ label: "x".repeat(120) })).toBe(true);
  });

  describe("attributes", () => {
    const entries = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, "v"]));

    test("allows at most 8 entries", () => {
      expect(create({ attributes: entries(8) })).toBe(true);
      expect(create({ attributes: entries(9) })).toBe(false);
    });

    test.each([
      ["an uppercase name", { Shape: "x" }],
      ["a hyphenated name", { "a-b": "x" }],
      ["a 33-character name", { ["a".repeat(33)]: "x" }],
      ["an empty name", { "": "x" }],
      ["an empty value", { shape: "" }],
      ["a 65-character value", { shape: "x".repeat(65) }],
      ["markup in a value", { shape: "<b>" }],
      ["a control character", { shape: "a\u0007b" }],
      ["a line break", { shape: "a\nb" }],
      ["a number value", { price: 5 }],
      ["a null value", { shape: null }],
      ["a nested object", { shape: { a: "b" } }],
      ["an array", ["x"]],
    ])("rejects %s", (_label, attributes) => {
      expect(create({ attributes })).toBe(false);
    });

    test.each(["__proto__", "constructor", "prototype"])(
      "rejects the reserved attribute name %s",
      (name) => {
        const attributes: unknown = JSON.parse(`{"${name}":"x"}`);
        expect(create({ attributes })).toBe(false);
        expect(patch({ attributes })).toBe(false);
        expect(create({ attributes: { shape: "Circle" } })).toBe(true);
      },
    );

    test("accepts a name that only contains a reserved word", () => {
      expect(create({ attributes: { constructor_type: "x" } })).toBe(true);
    });

    test("accepts a 32-character name and a 64-character value", () => {
      expect(create({ attributes: { ["a".repeat(32)]: "x".repeat(64) } })).toBe(
        true,
      );
    });
  });
});

describe("adminSizePatchSchema", () => {
  test("needs expectedUpdatedAt and one more field", () => {
    expect(patch({ label: "New" })).toBe(true);
    expect(patch({})).toBe(false);
    expect(adminSizePatchSchema.safeParse({ label: "New" }).success).toBe(
      false,
    );
  });

  test("accepts every field and applies the create limits", () => {
    expect(
      patch({
        label: "L",
        widthIn: 1,
        heightIn: 2,
        priceUsdCents: 100,
        sortOrder: 1,
        active: false,
        attributes: {},
      }),
    ).toBe(true);
    expect(patch({ priceUsdCents: 0 })).toBe(false);
    expect(patch({ attributes: { A: "x" } })).toBe(false);
    expect(patch({ currency: "USD" })).toBe(false);
  });

  test("rejects a malformed or non-UTC expectedUpdatedAt", () => {
    for (const expectedUpdatedAt of [
      "yesterday",
      "2026-01-02T03:04:05+02:00",
    ]) {
      expect(
        adminSizePatchSchema.safeParse({ expectedUpdatedAt, label: "x" })
          .success,
      ).toBe(false);
    }
  });
});

// The optional reference price. The schema only checks the value itself;
// whether it is above the size's price is decided by the service and the
// database check constraint, because a PATCH may change either side.
describe("compareAtPriceUsdCents", () => {
  test("is optional on create and may be an integer or null", () => {
    expect(create({})).toBe(true);
    expect(create({ compareAtPriceUsdCents: 9800 })).toBe(true);
    expect(create({ compareAtPriceUsdCents: null })).toBe(true);
  });

  test("is optional on patch and may be an integer or null", () => {
    expect(patch({ compareAtPriceUsdCents: 9800 })).toBe(true);
    expect(patch({ compareAtPriceUsdCents: null })).toBe(true);
  });

  test.each([2, 1_000_000])("accepts %i cents", (value) => {
    expect(create({ compareAtPriceUsdCents: value })).toBe(true);
    expect(patch({ compareAtPriceUsdCents: value })).toBe(true);
  });

  test.each([0, -1, 1_000_001, 12.5, "9800", true, []])(
    "rejects %j",
    (value) => {
      expect(create({ compareAtPriceUsdCents: value })).toBe(false);
      expect(patch({ compareAtPriceUsdCents: value })).toBe(false);
    },
  );

  test("counts as the one field a patch needs besides expectedUpdatedAt", () => {
    expect(patch({ compareAtPriceUsdCents: null })).toBe(true);
  });

  test("rejects the public field names", () => {
    expect(create({ compareAtUsdCents: 9800 })).toBe(false);
    expect(create({ discountPercent: 50 })).toBe(false);
    expect(create({ compareAtEnabled: true })).toBe(false);
  });
});
