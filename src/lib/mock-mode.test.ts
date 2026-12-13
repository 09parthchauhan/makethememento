import { afterEach, describe, expect, test, vi } from "vitest";

import {
  assertBackendServicesAvailable,
  MOCK_MODE_BACKEND_ERROR,
  MOCK_MODE_PRODUCTION_ERROR,
  resolveRuntimeMode,
} from "./mock-mode";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("runtime mode", () => {
  test.each([
    ["development with MOCK_MODE=true", "development", "true", "mock"],
    ["development with MOCK_MODE=false", "development", "false", "server"],
    ["development without MOCK_MODE", "development", undefined, "server"],
    ["production with MOCK_MODE=false", "production", "false", "server"],
    ["production without MOCK_MODE", "production", undefined, "server"],
  ] as const)(
    "selects server mode for %s",
    (_label, NODE_ENV, MOCK_MODE, mode) => {
      expect(resolveRuntimeMode({ NODE_ENV, MOCK_MODE })).toBe(mode);
    },
  );

  test("rejects production with MOCK_MODE=true", () => {
    expect(() =>
      resolveRuntimeMode({ NODE_ENV: "production", MOCK_MODE: "true" }),
    ).toThrow(MOCK_MODE_PRODUCTION_ERROR);
  });

  test("blocks backend services only in development mock mode", () => {
    expect(() =>
      assertBackendServicesAvailable({
        NODE_ENV: "development",
        MOCK_MODE: "true",
      }),
    ).toThrow(MOCK_MODE_BACKEND_ERROR);
    expect(() =>
      assertBackendServicesAvailable({
        NODE_ENV: "development",
        MOCK_MODE: "false",
      }),
    ).not.toThrow();
  });

  test("uses current exact environment values before and after module reload", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("MOCK_MODE", "true");
    const loaded = await import("./mock-mode");
    expect(loaded.resolveRuntimeMode(process.env)).toBe("mock");

    vi.stubEnv("MOCK_MODE", "false");
    expect(loaded.resolveRuntimeMode(process.env)).toBe("server");

    vi.stubEnv("MOCK_MODE", "TRUE");
    expect(loaded.resolveRuntimeMode(process.env)).toBe("server");

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MOCK_MODE", "true");
    expect(() => loaded.resolveRuntimeMode(process.env)).toThrow(
      MOCK_MODE_PRODUCTION_ERROR,
    );

    vi.resetModules();
    const reloaded = await import("./mock-mode");
    expect(() => reloaded.resolveRuntimeMode(process.env)).toThrow(
      MOCK_MODE_PRODUCTION_ERROR,
    );
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("MOCK_MODE", " true ");
    expect(reloaded.resolveRuntimeMode(process.env)).toBe("server");
  });
});
