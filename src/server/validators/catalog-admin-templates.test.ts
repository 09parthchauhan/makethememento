import { describe, expect, test } from "vitest";

import {
  adminPrintAreaSchema,
  adminTemplateCreateSchema,
  adminTemplatePatchSchema,
} from "./catalog";

const stamp = "2026-01-02T03:04:05.678Z";
const productId = "11111111-1111-4111-8111-111111111111";
const otherId = "33333333-3333-4333-8333-333333333333";
const uuid = "44444444-4444-4444-8444-444444444444";
const base = {
  variantLabel: "Standard",
  templateImageKey: `templates/${productId}/${uuid}.png`,
  printArea: { x: 0, y: 0, width: 1200, height: 1600 },
  bleedPx: 30,
  edgeMode: "wrap",
};
const create = (fields: Record<string, unknown>) =>
  adminTemplateCreateSchema(productId).safeParse({ ...base, ...fields })
    .success;
const patch = (fields: Record<string, unknown>) =>
  adminTemplatePatchSchema(productId).safeParse({
    expectedUpdatedAt: stamp,
    ...fields,
  }).success;

describe("adminTemplateCreateSchema", () => {
  test("accepts a minimal and a full template", () => {
    expect(create({})).toBe(true);
    expect(
      create({
        sizeId: uuid,
        thicknessMm: 18.5,
        material: "Pine",
        sortOrder: 2,
      }),
    ).toBe(true);
    expect(create({ sizeId: null, thicknessMm: null, material: null })).toBe(
      true,
    );
  });

  test.each([
    ["another product", `templates/${otherId}/${uuid}.png`],
    ["a wrong extension", `templates/${productId}/${uuid}.webp`],
    ["a jpg extension", `templates/${productId}/${uuid}.jpg`],
    ["an extra path segment", `templates/${productId}/x/${uuid}.png`],
    ["a dot-dot segment", `templates/${productId}/../${uuid}.png`],
    [
      "an uppercase uuid",
      `templates/${productId}/AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA.png`,
    ],
    ["the products/ prefix", `products/${productId}/${uuid}.png`],
    ["a leading slash", `/templates/${productId}/${uuid}.png`],
    ["a trailing newline", `templates/${productId}/${uuid}.png\n`],
    ["a non-uuid name", `templates/${productId}/logo.png`],
    ["an empty key", ""],
  ])("rejects a template key with %s", (_label, templateImageKey) => {
    expect(create({ templateImageKey })).toBe(false);
  });

  test("rejects a missing or null edgeMode and an unknown one", () => {
    const { edgeMode: _omit, ...rest } = base;
    void _omit;
    expect(adminTemplateCreateSchema(productId).safeParse(rest).success).toBe(
      false,
    );
    expect(create({ edgeMode: null })).toBe(false);
    expect(create({ edgeMode: "stretch" })).toBe(false);
    for (const edgeMode of ["none", "wrap", "mirror"]) {
      expect(create({ edgeMode })).toBe(true);
    }
  });

  test.each([0, 300])("accepts bleedPx %i", (bleedPx) => {
    expect(create({ bleedPx })).toBe(true);
  });

  test.each([301, -1, 1.5, "30"])("rejects bleedPx %j", (bleedPx) => {
    expect(create({ bleedPx })).toBe(false);
  });

  test.each([
    ["currency", "USD"],
    ["productId", productId],
    ["id", uuid],
    ["active", true],
    ["createdAt", stamp],
    ["sizeId", "not-a-uuid"],
    ["variantLabel", ""],
    ["variantLabel", "x".repeat(81)],
    ["variantLabel", "a\nb"],
    ["material", ""],
    ["material", "x".repeat(61)],
    ["material", "a<b"],
    ["thicknessMm", 0],
    ["thicknessMm", 10000],
    ["thicknessMm", 1.234],
    ["sortOrder", 10001],
  ])("rejects %s = %j", (key, value) => {
    expect(create({ [key]: value })).toBe(false);
  });

  test("accepts the length limits", () => {
    expect(
      create({ variantLabel: "x".repeat(80), material: "m".repeat(60) }),
    ).toBe(true);
  });

  test("a product id in upper case still builds a lowercase key rule", () => {
    const upper = productId.toUpperCase();
    expect(adminTemplateCreateSchema(upper).safeParse(base).success).toBe(true);
  });
});

describe("adminPrintAreaSchema", () => {
  const ok = { x: 0, y: 0, width: 1200, height: 1600 };
  const parse = (value: unknown) =>
    adminPrintAreaSchema.safeParse(value).success;

  test("accepts the edges of the 2400 px canvas", () => {
    expect(parse({ x: 1200, y: 800, width: 1200, height: 1600 })).toBe(true);
    expect(parse({ x: 0, y: 0, width: 1, height: 1 })).toBe(true);
  });

  test.each([
    ["a float", { ...ok, x: 1.5 }],
    ["a float width", { ...ok, width: 10.5 }],
    ["a negative x", { ...ok, x: -1 }],
    ["a negative y", { ...ok, y: -1 }],
    ["zero width", { ...ok, width: 0 }],
    ["zero height", { ...ok, height: 0 }],
    ["x + width = 2401", { x: 1201, y: 0, width: 1200, height: 100 }],
    ["y + height = 2401", { x: 0, y: 801, width: 100, height: 1600 }],
    ["a string value", { ...ok, x: "0" }],
    ["an extra key", { ...ok, rotation: 0 }],
    ["a missing key", { x: 0, y: 0, width: 5 }],
    ["null", null],
  ])("rejects %s", (_label, value) => {
    expect(parse(value)).toBe(false);
  });
});

describe("adminTemplatePatchSchema", () => {
  test("needs expectedUpdatedAt and one more field", () => {
    expect(patch({ variantLabel: "New" })).toBe(true);
    expect(patch({})).toBe(false);
    expect(
      adminTemplatePatchSchema(productId).safeParse({ variantLabel: "New" })
        .success,
    ).toBe(false);
  });

  test("accepts active (archive) and every optional field", () => {
    expect(patch({ active: false })).toBe(true);
    expect(
      patch({
        sizeId: null,
        variantLabel: "V",
        templateImageKey: `templates/${productId}/${uuid}.png`,
        printArea: { x: 0, y: 0, width: 10, height: 10 },
        bleedPx: 0,
        edgeMode: "none",
        thicknessMm: null,
        material: null,
        sortOrder: 0,
      }),
    ).toBe(true);
  });

  test("applies the create rules", () => {
    expect(patch({ edgeMode: null })).toBe(false);
    expect(patch({ bleedPx: 301 })).toBe(false);
    expect(
      patch({ templateImageKey: `templates/${otherId}/${uuid}.png` }),
    ).toBe(false);
    expect(
      patch({ printArea: { x: 1201, y: 0, width: 1200, height: 1 } }),
    ).toBe(false);
    expect(patch({ currency: "USD" })).toBe(false);
  });
});
