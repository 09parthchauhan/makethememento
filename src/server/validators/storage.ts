import { z } from "zod";

export const signedDesignLinkSchema = z
  .strictObject({
    designId: z.uuid(),
    kind: z.enum(["original", "preview", "print"]),
    expiresIn: z.number().int().min(1).max(300),
  })
  .refine((value) => value.kind !== "print" || value.expiresIn <= 60);

// Conservative object-key grammar. No encoded separators, dot segments, query
// strings or absolute paths can escape the public product-images namespace.
export const productImageSchema = z.strictObject({
  bucket: z.literal("product-images"),
  key: z
    .string()
    .min(1)
    .max(1024)
    .refine((key) =>
      key
        .split("/")
        .every((segment) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(segment)),
    ),
});
