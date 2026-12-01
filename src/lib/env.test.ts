import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import type { validateServerEnv as ServerEnvValidator } from "./env";
import { publicEnv, publicEnvSchema } from "./env.public";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));

const fixture = {
  DATABASE_URL:
    "postgresql://verification:verification@127.0.0.1:1/verification",
  STORAGE_URL: "https://storage.invalid",
  STORAGE_KEY: "verification-only-storage",
  RAZORPAY_KEY_ID: "verification-only-razorpay-id",
  RAZORPAY_KEY_SECRET: "verification-only-razorpay-secret",
  RAZORPAY_WEBHOOK_SECRET: "verification-only-webhook-secret",
  EMAIL_API_KEY: "verification-only-email",
  AUTH_SECRET: "verification-only-auth-not-a-real-secret",
  APP_URL: "http://127.0.0.1:3000",
  SENTRY_DSN: "https://verification@monitoring.invalid/1",
  INNGEST_EVENT_KEY: "verification-only-event",
  INNGEST_SIGNING_KEY: "verification-only-signing",
  UPSTASH_REDIS_REST_URL: "https://redis.invalid",
  UPSTASH_REDIS_REST_TOKEN: "verification-only-redis",
  AUTH_GOOGLE_ID: "verification-only-google-id",
  AUTH_GOOGLE_SECRET: "verification-only-google-secret",
  EMAIL_FROM: "Verification <no-reply@email.invalid>",
};

let validateServerEnv: typeof ServerEnvValidator;

beforeAll(async () => {
  for (const [name, value] of Object.entries(fixture)) {
    vi.stubEnv(name, value);
  }
  ({ validateServerEnv } = await import("./env"));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("server environment boundary", () => {
  test("accepts all documented variables without exposing extras", () => {
    expect(
      validateServerEnv({ ...fixture, UNDOCUMENTED_VARIABLE: "not-exposed" }),
    ).toEqual(fixture);
  });

  for (const name of Object.keys(fixture)) {
    test.each([undefined, "", " \t "])(
      "rejects missing or blank " + name + " (%s)",
      (value) => {
        expect(() => validateServerEnv({ ...fixture, [name]: value })).toThrow(
          name,
        );
      },
    );
  }

  test.each([
    ["DATABASE_URL", "https://database.invalid"],
    ["STORAGE_URL", "not-a-url"],
    ["STORAGE_URL", "ftp://storage.invalid"],
    ["APP_URL", "javascript:alert(1)"],
    ["SENTRY_DSN", "not-a-url"],
    ["UPSTASH_REDIS_REST_URL", "not-a-url"],
  ])("rejects invalid URL in %s", (name, value) => {
    expect(() => validateServerEnv({ ...fixture, [name]: value })).toThrow(
      name,
    );
  });

  test.each([
    "no-reply@email.invalid",
    "Verification <no-reply@email.invalid>",
  ])("accepts sender address %s in EMAIL_FROM", (value) => {
    expect(
      validateServerEnv({ ...fixture, EMAIL_FROM: value }).EMAIL_FROM,
    ).toBe(value);
  });

  test.each([
    "not-an-email",
    "Verification <not-an-email>",
    "Verification no-reply@email.invalid",
    "no-reply@email.invalid\r\nBcc: other@email.invalid",
  ])("rejects malformed sender address in EMAIL_FROM (%j)", (value) => {
    expect(() => validateServerEnv({ ...fixture, EMAIL_FROM: value })).toThrow(
      "EMAIL_FROM",
    );
  });

  test("verification script supplies every variable with valid fake values", async () => {
    const { verificationEnv } =
      await import("../../scripts/verification-env.mjs");
    expect(Object.keys(verificationEnv).sort()).toEqual(
      Object.keys(fixture).sort(),
    );
    expect(() => validateServerEnv(verificationEnv)).not.toThrow();
  });

  test("reports invalid variable names without printing their values", () => {
    const privateValue = "invalid-private-value-that-must-not-be-printed";
    try {
      validateServerEnv({ ...fixture, DATABASE_URL: privateValue });
      expect.fail("Invalid configuration was accepted");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).toContain("DATABASE_URL");
      expect(String(error)).not.toContain(privateValue);
    }
  });
});

describe("public environment boundary", () => {
  test("exposes no server configuration", () => {
    expect(publicEnv).toEqual({});
    expect(publicEnvSchema.safeParse(fixture).success).toBe(false);
  });
});
