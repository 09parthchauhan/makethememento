import { z } from "zod";

export const mfaCodeBodySchema = z.strictObject({
  code: z.string().regex(/^\d{6}$/),
});

export const mfaVerifyBodySchema = z.union([
  z.strictObject({ code: z.string().regex(/^\d{6}$/) }),
  z.strictObject({ recoveryCode: z.string().trim().min(16).max(32) }),
]);

export const mfaEmptyBodySchema = z.strictObject({});

export type MfaVerifyBody = z.output<typeof mfaVerifyBodySchema>;
