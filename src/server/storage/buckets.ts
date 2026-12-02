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
