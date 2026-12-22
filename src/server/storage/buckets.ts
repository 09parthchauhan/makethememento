import { z } from "zod";

// Shared with the Node setup script; keep this module free of server secrets,
// server-only imports and aliases that Node's TypeScript stripping cannot resolve.
export const storageBuckets = Object.freeze([
  Object.freeze({ name: "product-images", public: true }),
  Object.freeze({ name: "customer-originals", public: false }),
  Object.freeze({ name: "customer-previews", public: false }),
  Object.freeze({ name: "print-files", public: false }),
] as const);

export type DesignFileKind = "original" | "preview" | "print";

const referenceSchema = z.strictObject({
  designId: z.uuid(),
  kind: z.enum(["original", "preview", "print"]),
});

export function designFileKey(designId: string, kind: DesignFileKind): string {
  const parsed = referenceSchema.safeParse({ designId, kind });
  if (!parsed.success) {
    throw new TypeError("Invalid design file reference.");
  }
  return `designs/${parsed.data.designId}/${parsed.data.kind}`;
}

export const PRODUCT_IMAGES_BUCKET = "product-images";

export type ProductImagePurpose = "gallery" | "template";

const LOWER_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const productImageReferenceSchema = z.strictObject({
  productId: z.string().regex(LOWER_UUID),
  purpose: z.enum(["gallery", "template"]),
  objectId: z.string().regex(LOWER_UUID),
});

/**
 * The only way to name a product image object. The server always chooses
 * the key: products/{productId}/{uuid}.webp for gallery images and
 * templates/{productId}/{uuid}.png for print templates.
 */
export function productImageKey(
  productId: string,
  purpose: ProductImagePurpose,
  objectId: string = crypto.randomUUID(),
): string {
  const parsed = productImageReferenceSchema.safeParse({
    productId,
    purpose,
    objectId,
  });
  if (!parsed.success) {
    throw new TypeError("Invalid product image reference.");
  }
  const { productId: id, objectId: object } = parsed.data;
  return parsed.data.purpose === "gallery"
    ? `products/${id}/${object}.webp`
    : `templates/${id}/${object}.png`;
}
