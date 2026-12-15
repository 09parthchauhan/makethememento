import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("Drizzle configuration mode guard", () => {
  test("refuses mock mode before exposing database credentials to Drizzle Kit", async () => {
    vi.stubEnv("MOCK_MODE", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://local.invalid/database");

    await expect(import("../../drizzle.config")).rejects.toThrow(
      "Operator commands require MOCK_MODE to be disabled.",
    );
  });

  test("loads normal configuration when mock mode is unset", async () => {
    const databaseUrl = "postgresql://user:local@localhost:5432/store_test";
    vi.stubEnv("MOCK_MODE", "");
    vi.stubEnv("DATABASE_URL", databaseUrl);

    const { default: config } = await import("../../drizzle.config");

    expect(config).toMatchObject({
      dialect: "postgresql",
      dbCredentials: { url: databaseUrl },
    });
  });

  test.each([
    "postgresql://user:local@db.invalid:5432/store",
    "postgresql://user:local@db.INVALID:5432/store",
  ])(
    "refuses placeholder hostname %s before Drizzle receives it",
    async (databaseUrl) => {
      vi.stubEnv("DATABASE_URL", databaseUrl);

      await expect(import("../../drizzle.config")).rejects.toThrow(
        "Drizzle commands refuse placeholder DATABASE_URL values.",
      );
    },
  );

  test("refuses the exact placeholder host and port 127.0.0.1:1", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://user:local@127.0.0.1:1/store");

    await expect(import("../../drizzle.config")).rejects.toThrow(
      "Drizzle commands refuse placeholder DATABASE_URL values.",
    );
  });

  test.each([
    "postgresql://user:local@127.0.0.1:15432/store_test",
    "postgresql://user:pass.invalid@db.example:5432/store_test",
  ])("preserves non-placeholder database URL %s", async (databaseUrl) => {
    vi.stubEnv("DATABASE_URL", databaseUrl);

    const { default: config } = await import("../../drizzle.config");

    expect(config).toMatchObject({ dbCredentials: { url: databaseUrl } });
  });

  test("leaves malformed URLs to the existing Drizzle validation path", async () => {
    const databaseUrl = "not-a-valid-url";
    vi.stubEnv("DATABASE_URL", databaseUrl);

    const { default: config } = await import("../../drizzle.config");

    expect(config).toMatchObject({ dbCredentials: { url: databaseUrl } });
  });

  test("loads a valid database URL", async () => {
    const databaseUrl = "postgresql://user:local@localhost:5432/store_test";
    vi.stubEnv("DATABASE_URL", databaseUrl);

    const { default: config } = await import("../../drizzle.config");

    expect(config).toMatchObject({ dbCredentials: { url: databaseUrl } });
  });

  test.each([
    ["true", "MOCK_MODE=true is prohibited when NODE_ENV=production."],
    ["TRUE", "MOCK_MODE must be unset, empty, or false in production."],
    ["1", "MOCK_MODE must be unset, empty, or false in production."],
  ])(
    "rejects production MOCK_MODE value %s before Drizzle configuration",
    async (MOCK_MODE, error) => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("MOCK_MODE", MOCK_MODE);

      await expect(import("../../drizzle.config")).rejects.toThrow(error);
    },
  );

  test.each(["", "false"])(
    "allows production operator configuration when MOCK_MODE is %j",
    async (MOCK_MODE) => {
      const databaseUrl = "postgresql://user:local@localhost:5432/store_test";
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("MOCK_MODE", MOCK_MODE);
      vi.stubEnv("DATABASE_URL", databaseUrl);

      const { default: config } = await import("../../drizzle.config");

      expect(config).toMatchObject({ dbCredentials: { url: databaseUrl } });
    },
  );
});
