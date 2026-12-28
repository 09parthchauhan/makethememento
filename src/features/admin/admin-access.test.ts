import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("resolveAdminAccess", () => {
  test("returns unavailable in development mock mode without evaluating server env or auth guards", async () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: "development",
      NEXT_PHASE: "phase-development-server",
      MOCK_MODE: "true",
    };

    const { resolveAdminAccess } = await import("./admin-access");
    await expect(resolveAdminAccess()).resolves.toEqual({
      kind: "unavailable",
    });
  });
});
