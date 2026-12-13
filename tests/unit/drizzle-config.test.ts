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
});
