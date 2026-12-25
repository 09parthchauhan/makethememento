import { describe, expect, test } from "vitest";

import { auditActionSchema } from "./catalog";

describe("auditActionSchema", () => {
  test("accepts the marker the catalogue import writes once per product", () => {
    expect(
      auditActionSchema.safeParse("product.catalogue_import").success,
    ).toBe(true);
  });

  test("still refuses unknown actions, and the marker for other entities", () => {
    expect(auditActionSchema.safeParse("product.delete").success).toBe(false);
    expect(auditActionSchema.safeParse("size.catalogue_import").success).toBe(
      false,
    );
  });
});
