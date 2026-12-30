import "server-only";

import { z } from "zod";

import { assertBackendServicesAvailable } from "./mock-mode";

const required = z.string().refine((value) => value.trim().length > 0);
// Signs and encrypts Auth.js values and keys the rate-limit HMACs, so it must
// be long and random. Surrounding whitespace does not count toward the minimum.
const AUTH_SECRET_MIN_LENGTH = 32;
const authSecret = z
  .string()
  .refine((value) => value.trim().length >= AUTH_SECRET_MIN_LENGTH);
// Canonical base64 for exactly 32 random bytes (AES-256-GCM key).
const MFA_KEY_BASE64 = /^[A-Za-z0-9+/]{43}=$/;
const twoFactorEncryptionKey = z.string().refine((value) => {
  if (!MFA_KEY_BASE64.test(value)) return false;
  const decoded = Buffer.from(value, "base64");
  return decoded.length === 32 && decoded.toString("base64") === value;
});
// Server-only staged rollout flag. Defaults to enforced (true) when unset or
// empty; only explicit "false" disables enforcement during Phase A rollout.
const adminMfaEnforced = z.enum(["", "true", "false"]).optional();

// Server-only legacy v1 AES-GCM MFA envelope compatibility switch.
// Defaults to false (strict v2 AAD-bound only). Set to "true" ONLY during a
// controlled migration window for pre-existing v1 rows (POST-004).
const twoFactorAllowLegacyV1 = z.enum(["", "true", "false"]).optional();

export function isAdminMfaEnforced(value: string | undefined): boolean {
  return value !== "false";
}

export function isLegacyMfaV1Allowed(value: string | undefined): boolean {
  return value === "true";
}
const httpUrl = z.url({ protocol: /^https?$/ });
const emailAddress = z.email();
// A bare address or "Name <address>". Line breaks are refused outright so the
// value can never add extra mail headers.
const emailSender = z.string().refine((value) => {
  if (/[\r\n]/.test(value)) return false;
  const named = /^[^<>]+ <([^<>]+)>$/.exec(value);
  const address = named ? named[1] : value;
  return address !== undefined && emailAddress.safeParse(address).success;
});

export const serverEnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }),
  STORAGE_URL: httpUrl,
  STORAGE_KEY: required,
  RAZORPAY_KEY_ID: required,
  RAZORPAY_KEY_SECRET: required,
  RAZORPAY_WEBHOOK_SECRET: required,
  EMAIL_API_KEY: required,
  AUTH_SECRET: authSecret,
  APP_URL: httpUrl,
  SENTRY_DSN: httpUrl,
  INNGEST_EVENT_KEY: required,
  INNGEST_SIGNING_KEY: required,
  UPSTASH_REDIS_REST_URL: httpUrl,
  UPSTASH_REDIS_REST_TOKEN: required,
  AUTH_GOOGLE_ID: required,
  AUTH_GOOGLE_SECRET: required,
  EMAIL_FROM: emailSender,
  TWO_FACTOR_ENCRYPTION_KEY: twoFactorEncryptionKey,
  ADMIN_MFA_ENFORCED: adminMfaEnforced,
  TWO_FACTOR_ALLOW_LEGACY_V1: twoFactorAllowLegacyV1,
});

// Production serves customers over HTTPS only: APP_URL pins Auth.js callback
// and email-link URLs and decides whether session cookies are Secure.
// Development and tests may keep using plain-HTTP localhost.
function isPlainHttpInProduction(input: Record<string, unknown>): boolean {
  if (input.NODE_ENV !== "production") return false;
  if (typeof input.APP_URL !== "string") return false;
  return (
    URL.canParse(input.APP_URL) && new URL(input.APP_URL).protocol === "http:"
  );
}

export function validateServerEnv(input: Record<string, unknown>) {
  assertBackendServicesAvailable({
    NODE_ENV: input.NODE_ENV,
    MOCK_MODE: input.MOCK_MODE,
    NEXT_PHASE: input.NEXT_PHASE,
    NEXT_RUNTIME: input.NEXT_RUNTIME,
  });
  const result = serverEnvSchema.safeParse(input);
  // Zod issues can contain raw input. Report names only, never issue objects.
  const names = new Set(
    result.success
      ? []
      : result.error.issues.map((issue) => String(issue.path[0])),
  );
  if (isPlainHttpInProduction(input)) names.add("APP_URL");
  if (!result.success || names.size > 0) {
    throw new Error(
      `Invalid server environment variables: ${[...names].join(", ")}`,
    );
  }
  return Object.freeze(result.data);
}

export const env = validateServerEnv(process.env);
