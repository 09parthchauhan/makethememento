import { describe, expect, test } from "vitest";

import { templateImageKeySchema } from "@/server/validators/catalog";

import { PRODUCT_IMAGES_BUCKET, productImageKey } from "./buckets";

const productId = "11111111-1111-4111-8111-111111111111";
const objectId = "22222222-2222-4222-8222-222222222222";
const uuidV4 =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

describe("productImageKey", () => {
  test("gallery keys are products/{productId}/{uuid}.webp", () => {
    expect(productImageKey(productId, "gallery", objectId)).toBe(
      `products/${productId}/${objectId}.webp`,
    );
  });

  test("template keys are templates/{productId}/{uuid}.png", () => {
    expect(productImageKey(productId, "template", objectId)).toBe(
      `templates/${productId}/${objectId}.png`,
    );
  });

  test("generates a fresh lowercase v4 uuid by default", () => {
    const first = productImageKey(productId, "gallery");
    const second = productImageKey(productId, "gallery");
    expect(first).toMatch(
      new RegExp(`^products/${productId}/${uuidV4}\\.webp$`),
    );
    expect(first).not.toBe(second);
  });

  test("a generated template key passes the template routes' key rule", () => {
    const key = productImageKey(productId, "template");
    expect(templateImageKeySchema(productId).safeParse(key).success).toBe(true);
    expect(
      templateImageKeySchema("33333333-3333-4333-8333-333333333333").safeParse(
        key,
      ).success,
    ).toBe(false);
  });

  test.each([
    ["a non-uuid product id", "../x", "gallery", objectId],
    [
      "an uppercase product id",
      "aaaaaaaa-1111-4111-8111-111111111111".toUpperCase(),
      "gallery",
      objectId,
    ],
    ["a traversal object id", productId, "gallery", "../../etc"],
    ["an unknown purpose", productId, "banner", objectId],
  ])("refuses %s without echoing it", (_label, id, purpose, object) => {
    expect(() =>
      productImageKey(id, purpose as "gallery", object),
    ).toThrowError(new TypeError("Invalid product image reference."));
  });

  test("the bucket name is the literal product-images", () => {
    expect(PRODUCT_IMAGES_BUCKET).toBe("product-images");
  });
});
