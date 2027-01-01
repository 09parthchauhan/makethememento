import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import type { validateServerEnv as ServerEnvValidator } from "./env";
import { publicEnv, publicEnvSchema, validateFrontendEnv } from "./env.public";
import { resolveRuntimeMode } from "./mock-mode";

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
  TWO_FACTOR_ENCRYPTION_KEY: "WlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlo=",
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

  describe("AUTH_SECRET strength", () => {
    const secretOfLength = (length: number) => "s".repeat(length);

    test.each([1, 16, 31])("rejects a %i-character AUTH_SECRET", (length) => {
      expect(() =>
        validateServerEnv({ ...fixture, AUTH_SECRET: secretOfLength(length) }),
      ).toThrow("AUTH_SECRET");
    });

    test.each([32, 33, 64])("accepts a %i-character AUTH_SECRET", (length) => {
      const AUTH_SECRET = secretOfLength(length);
      expect(validateServerEnv({ ...fixture, AUTH_SECRET }).AUTH_SECRET).toBe(
        AUTH_SECRET,
      );
    });

    test("does not count surrounding whitespace toward the minimum", () => {
      expect(() =>
        validateServerEnv({
          ...fixture,
          AUTH_SECRET: `  ${secretOfLength(30)}  `,
        }),
      ).toThrow("AUTH_SECRET");
    });

    test("names the variable without printing the rejected secret", () => {
      const short = "short-private-secret-value";
      let thrown: unknown;
      try {
        validateServerEnv({ ...fixture, AUTH_SECRET: short });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect(String(thrown)).toContain("AUTH_SECRET");
      expect(String(thrown)).not.toContain(short);
    });
  });

  describe("APP_URL scheme by NODE_ENV", () => {
    test("rejects MOCK_MODE=true in production before server configuration validation", () => {
      expect(() =>
        validateServerEnv({ NODE_ENV: "production", MOCK_MODE: "true" }),
      ).toThrow("MOCK_MODE=true is prohibited when NODE_ENV=production.");
    });

    test.each(["false", undefined])(
      "keeps production server validation active when MOCK_MODE is %s",
      (MOCK_MODE) => {
        expect(() =>
          validateServerEnv({
            ...fixture,
            APP_URL: "https://store.invalid",
            NODE_ENV: "production",
            MOCK_MODE,
          }),
        ).not.toThrow();
        expect(() =>
          validateServerEnv({
            NODE_ENV: "production",
            MOCK_MODE,
          }),
        ).toThrow("DATABASE_URL");
      },
    );

    test.each([
      ["http://store.invalid"],
      ["http://127.0.0.1:3000"],
      ["HTTP://store.invalid"],
    ])("rejects the plain-HTTP APP_URL %s in production", (APP_URL) => {
      expect(() =>
        validateServerEnv({ ...fixture, APP_URL, NODE_ENV: "production" }),
      ).toThrow("APP_URL");
    });

    test("accepts an HTTPS APP_URL in production", () => {
      expect(
        validateServerEnv({
          ...fixture,
          APP_URL: "https://store.invalid",
          NODE_ENV: "production",
        }).APP_URL,
      ).toBe("https://store.invalid");
    });

    test.each([["development"], ["test"], [undefined]])(
      "keeps plain HTTP working when NODE_ENV is %s",
      (NODE_ENV) => {
        expect(validateServerEnv({ ...fixture, NODE_ENV }).APP_URL).toBe(
          "http://127.0.0.1:3000",
        );
      },
    );

    test("still rejects non-HTTP schemes in production", () => {
      expect(() =>
        validateServerEnv({
          ...fixture,
          APP_URL: "javascript:alert(1)",
          NODE_ENV: "production",
        }),
      ).toThrow("APP_URL");
    });

    test("names APP_URL without printing its value", () => {
      const APP_URL = "http://private-host.invalid/secret-path";
      let thrown: unknown;
      try {
        validateServerEnv({ ...fixture, APP_URL, NODE_ENV: "production" });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect(String(thrown)).toContain("APP_URL");
      expect(String(thrown)).not.toContain("private-host");
    });

    test("the offline verification configuration is valid in production", async () => {
      const { verificationEnv } =
        await import("../../scripts/verification-env.mjs");
      expect(() =>
        validateServerEnv({ ...verificationEnv, NODE_ENV: "production" }),
      ).not.toThrow();
    });
  });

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

  describe("TWO_FACTOR_ENCRYPTION_KEY and TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS", () => {
    const previousKey = Buffer.alloc(32, 0x5b).toString("base64");

    test.each([
      "short",
      Buffer.alloc(16, 0x11).toString("base64"),
      ` ${fixture.TWO_FACTOR_ENCRYPTION_KEY} `,
      "not-valid-base64!!!",
    ])("rejects invalid TWO_FACTOR_ENCRYPTION_KEY (%j)", (value) => {
      expect(() =>
        validateServerEnv({ ...fixture, TWO_FACTOR_ENCRYPTION_KEY: value }),
      ).toThrow("TWO_FACTOR_ENCRYPTION_KEY");
    });

    test.each([undefined, ""])(
      "accepts an unset previous key (%j)",
      (TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS) => {
        expect(() =>
          validateServerEnv({ ...fixture, TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS }),
        ).not.toThrow();
      },
    );

    test("treats an empty previous key as unset", () => {
      const parsed = validateServerEnv({
        ...fixture,
        TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: "",
      });
      expect(parsed.TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS).toBeUndefined();
    });

    test("accepts a different valid previous key", () => {
      expect(
        validateServerEnv({
          ...fixture,
          TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: previousKey,
        }).TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS,
      ).toBe(previousKey);
    });

    test.each([
      "short",
      Buffer.alloc(16, 0x11).toString("base64"),
      ` ${previousKey} `,
    ])("rejects invalid TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS (%j)", (value) => {
      expect(() =>
        validateServerEnv({
          ...fixture,
          TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: value,
        }),
      ).toThrow("TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS");
    });

    test("rejects a previous key equal to the current key", () => {
      expect(() =>
        validateServerEnv({
          ...fixture,
          TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: fixture.TWO_FACTOR_ENCRYPTION_KEY,
        }),
      ).toThrow("TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS");
    });
  });

  describe("removed MFA off-switches", () => {
    const productionFixture = { ...fixture, APP_URL: "https://store.invalid" };
    const realProduction = [
      ["VERCEL_ENV unset", { NODE_ENV: "production" }],
      ["VERCEL_ENV empty", { NODE_ENV: "production", VERCEL_ENV: "" }],
      [
        "VERCEL_ENV=production",
        { NODE_ENV: "production", VERCEL_ENV: "production" },
      ],
    ] as const;

    test.each(realProduction)(
      "ADMIN_MFA_ENFORCED=false fails startup in real production (%s)",
      (_label, runtime) => {
        expect(() =>
          validateServerEnv({
            ...productionFixture,
            ...runtime,
            ADMIN_MFA_ENFORCED: "false",
          }),
        ).toThrow("ADMIN_MFA_ENFORCED");
      },
    );

    test.each(realProduction)(
      "TWO_FACTOR_ALLOW_LEGACY_V1=true fails startup in real production (%s)",
      (_label, runtime) => {
        expect(() =>
          validateServerEnv({
            ...productionFixture,
            ...runtime,
            TWO_FACTOR_ALLOW_LEGACY_V1: "true",
          }),
        ).toThrow("TWO_FACTOR_ALLOW_LEGACY_V1");
      },
    );

    test.each(["FALSE", "off", "0", " false", "no"])(
      "any other weakening ADMIN_MFA_ENFORCED value (%j) also fails in real production",
      (ADMIN_MFA_ENFORCED) => {
        expect(() =>
          validateServerEnv({
            ...productionFixture,
            NODE_ENV: "production",
            ADMIN_MFA_ENFORCED,
          }),
        ).toThrow("ADMIN_MFA_ENFORCED");
      },
    );

    test("harmless leftovers do not block a production deploy", () => {
      for (const leftovers of [
        { ADMIN_MFA_ENFORCED: "true", TWO_FACTOR_ALLOW_LEGACY_V1: "false" },
        { ADMIN_MFA_ENFORCED: "", TWO_FACTOR_ALLOW_LEGACY_V1: "" },
      ]) {
        expect(() =>
          validateServerEnv({
            ...productionFixture,
            NODE_ENV: "production",
            ...leftovers,
          }),
        ).not.toThrow();
      }
    });

    test("the error names the variable but never echoes its value", () => {
      try {
        validateServerEnv({
          ...productionFixture,
          NODE_ENV: "production",
          ADMIN_MFA_ENFORCED: "off-for-debugging",
        });
        expect.fail("A disabled MFA switch was accepted in production");
      } catch (error) {
        expect(String(error)).toContain("ADMIN_MFA_ENFORCED");
        expect(String(error)).not.toContain("off-for-debugging");
      }
    });

    test.each([
      ["development", { NODE_ENV: "development" }],
      ["test", { NODE_ENV: "test" }],
      [
        "a Vercel preview build",
        { NODE_ENV: "production", VERCEL_ENV: "preview" },
      ],
    ] as const)(
      "outside real production (%s) the switches are inert and never exposed",
      (_label, runtime) => {
        const parsed = validateServerEnv({
          ...productionFixture,
          ...runtime,
          ADMIN_MFA_ENFORCED: "false",
          TWO_FACTOR_ALLOW_LEGACY_V1: "true",
        });
        expect(parsed).not.toHaveProperty("ADMIN_MFA_ENFORCED");
        expect(parsed).not.toHaveProperty("TWO_FACTOR_ALLOW_LEGACY_V1");
      },
    );
  });
});
describe("public environment boundary", () => {
  test("validates only allowlisted frontend values in development mock mode", () => {
    const input = {
      ...fixture,
      NODE_ENV: "development",
      NEXT_PHASE: "phase-development-server",
      MOCK_MODE: "true",
    };
    expect(resolveRuntimeMode(input)).toBe("mock");
    expect(validateFrontendEnv(input)).toEqual({});
    expect(validateFrontendEnv(input)).not.toHaveProperty("DATABASE_URL");
    expect(validateFrontendEnv(input)).not.toHaveProperty("AUTH_SECRET");
  });

  test("exposes no server configuration", () => {
    expect(publicEnv).toEqual({});
    expect(publicEnvSchema.safeParse(fixture).success).toBe(false);
  });
});
