import "server-only";

import { z } from "zod";

const required = z.string().refine((value) => value.trim().length > 0);
const httpUrl = z.url({ protocol: /^https?$/ });

export const serverEnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }),
  STORAGE_URL: httpUrl,
  STORAGE_KEY: required,
  RAZORPAY_KEY_ID: required,
  RAZORPAY_KEY_SECRET: required,
  RAZORPAY_WEBHOOK_SECRET: required,
  EMAIL_API_KEY: required,
  AUTH_SECRET: required,
  APP_URL: httpUrl,
  SENTRY_DSN: httpUrl,
  INNGEST_EVENT_KEY: required,
  INNGEST_SIGNING_KEY: required,
  UPSTASH_REDIS_REST_URL: httpUrl,
  UPSTASH_REDIS_REST_TOKEN: required,
});

export function validateServerEnv(input: Record<string, unknown>) {
  const result = serverEnvSchema.safeParse(input);
  if (!result.success) {
    // Zod issues can contain raw input. Report names only, never issue objects.
    const names = [
      ...new Set(result.error.issues.map((issue) => String(issue.path[0]))),
    ];
    throw new Error(
      `Invalid server environment variables: ${names.join(", ")}`,
    );
  }
  return Object.freeze(result.data);
}

export const env = validateServerEnv(process.env);
