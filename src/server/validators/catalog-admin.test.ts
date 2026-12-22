import { describe, expect, test } from "vitest";

import {
  adminCategoryPatchSchema,
  adminCategorySchema,
  safeText,
} from "./catalog";

const expectedUpdatedAt = "2026-01-02T03:04:05.678Z";
const patch = (fields: Record<string, unknown>) =>
  adminCategoryPatchSchema.safeParse({ expectedUpdatedAt, ...fields });

describe("safeText", () => {
  const name = safeText(1, 120);

  test("accepts ordinary single-line text", () => {
    expect(name.safeParse("Canvas & Wall Art").success).toBe(true);
  });

  test.each([
    ["an empty string", ""],
    ["121 characters", "a".repeat(121)],
    ["a less-than sign", "a<b"],
    ["a greater-than sign", "a>b"],
    ["a line feed", "a\nb"],
    ["a carriage return", "a\rb"],
    ["a tab", "a\tb"],
    ["a null character", "a\u0000b"],
    ["U+001F", "a\u001fb"],
    ["DEL (U+007F)", "a\u007fb"],
    ["C1 control U+0080", "a\u0080b"],
    ["C1 control U+0085", "a\u0085b"],
    ["C1 control U+009F", "a\u009fb"],
    ["line separator U+2028", "a\u2028b"],
    ["paragraph separator U+2029", "a\u2029b"],
    ["bidi override U+202A", "a\u202ab"],
    ["bidi override U+202E", "a\u202eb"],
    ["bidi isolate U+2066", "a\u2066b"],
    ["bidi isolate U+2069", "a\u2069b"],
  ])("refuses %s", (_label, value) => {
    expect(name.safeParse(value).success).toBe(false);
  });

  test("accepts 120 characters and non-ASCII text", () => {
    expect(name.safeParse("a".repeat(120)).success).toBe(true);
    expect(name.safeParse("あ".repeat(120)).success).toBe(true);
  });

  test("the multiline form allows a line feed but nothing else", () => {
    const description = safeText(0, 2000, { multiline: true });
    expect(description.safeParse("one\ntwo").success).toBe(true);
    expect(description.safeParse("one\r\ntwo").success).toBe(false);
    expect(description.safeParse("one\ttwo").success).toBe(false);
    expect(description.safeParse("<b>").success).toBe(false);
  });

  test.each([
    ["U+0085", "a\u0085b"],
    ["U+2028", "a\u2028b"],
    ["U+2029", "a\u2029b"],
    ["U+202E", "a\u202eb"],
    ["U+2067", "a\u2067b"],
  ])("the multiline form still refuses %s", (_label, value) => {
    expect(
      safeText(0, 2000, { multiline: true }).safeParse(value).success,
    ).toBe(false);
  });

  test("accepts the neighbours of the refused ranges", () => {
    expect(name.safeParse("a\u00a0b\u2027c\u202fd\u2065e\u206af").success).toBe(
      true,
    );
  });
});

describe("adminCategoryPatchSchema", () => {
  test("accepts every allowed field", () => {
    const result = patch({
      name: "New",
      description: "Text",
      sortOrder: 3,
      active: false,
    });
    expect(result.success).toBe(true);
  });

  test("accepts one field plus expectedUpdatedAt", () => {
    expect(patch({ active: true }).success).toBe(true);
  });

  test("refuses a body with only expectedUpdatedAt", () => {
    expect(patch({}).success).toBe(false);
  });

  test("refuses a body without expectedUpdatedAt", () => {
    expect(adminCategoryPatchSchema.safeParse({ name: "New" }).success).toBe(
      false,
    );
  });

  test.each(["slug", "id", "currency", "createdAt", "updatedAt", "products"])(
    "refuses the unknown key %s",
    (key) => {
      expect(patch({ name: "New", [key]: "x" }).success).toBe(false);
    },
  );

  test.each([
    ["2026-01-02"],
    ["2026-01-02T03:04:05+05:30"],
    ["2026-01-02T03:04:05"],
    ["yesterday"],
    [123],
    [null],
  ])("refuses expectedUpdatedAt %j", (value) => {
    expect(
      adminCategoryPatchSchema.safeParse({
        name: "New",
        expectedUpdatedAt: value,
      }).success,
    ).toBe(false);
  });

  test("accepts expectedUpdatedAt with and without milliseconds", () => {
    for (const value of ["2026-01-02T03:04:05Z", "2026-01-02T03:04:05.1Z"]) {
      expect(
        adminCategoryPatchSchema.safeParse({
          name: "New",
          expectedUpdatedAt: value,
        }).success,
      ).toBe(true);
    }
  });

  test.each([
    ["an empty name", { name: "" }],
    ["a 121-character name", { name: "a".repeat(121) }],
    ["a name with <", { name: "a<b" }],
    ["a name with a line break", { name: "a\nb" }],
    ["a null name", { name: null }],
    ["a description over 2000 characters", { description: "a".repeat(2001) }],
    ["a description over 6000 UTF-8 bytes", { description: "😀".repeat(1501) }],
    ["a description with >", { description: "a>b" }],
    ["a description with a carriage return", { description: "a\r\nb" }],
    ["sortOrder -1", { sortOrder: -1 }],
    ["sortOrder 10001", { sortOrder: 10001 }],
    ["a fractional sortOrder", { sortOrder: 1.5 }],
    ["a string sortOrder", { sortOrder: "1" }],
    ["a string active", { active: "true" }],
  ])("refuses %s", (_label, fields) => {
    expect(patch(fields).success).toBe(false);
  });

  test.each([
    ["an empty description", { description: "" }],
    ["a 2000-character description", { description: "a".repeat(2000) }],
    ["a description of exactly 6000 bytes", { description: "😀".repeat(1500) }],
    ["a description with line breaks", { description: "a\n\nb" }],
    ["sortOrder 0", { sortOrder: 0 }],
    ["sortOrder 10000", { sortOrder: 10000 }],
  ])("accepts %s", (_label, fields) => {
    expect(patch(fields).success).toBe(true);
  });
});

describe("adminCategorySchema", () => {
  const category = {
    id: "c47e9000-0000-4000-8000-000000000001",
    slug: "canvas-wall-art",
    name: "Canvas & Wall Art",
    description: "",
    sortOrder: 1,
    active: true,
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-01-02T03:04:05.678Z",
  };

  test("parses the contract shape", () => {
    expect(adminCategorySchema.parse(category)).toEqual(category);
  });

  test("refuses a record with a missing field", () => {
    const { updatedAt, ...rest } = category;
    void updatedAt;
    expect(adminCategorySchema.safeParse(rest).success).toBe(false);
  });
});
