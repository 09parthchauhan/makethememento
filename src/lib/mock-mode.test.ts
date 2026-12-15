import { afterEach, describe, expect, test, vi } from "vitest";

import {
  assertBackendServicesAvailable,
  MOCK_MODE_BACKEND_ERROR,
  MOCK_MODE_DEVELOPMENT_PHASE_ERROR,
  MOCK_MODE_INVALID_PRODUCTION_ERROR,
  MOCK_MODE_PRODUCTION_ERROR,
  resolveRuntimeMode,
} from "./mock-mode";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("runtime mode", () => {
  test.each([
    [
      "development server with exact MOCK_MODE=true activates mock mode",
      {
        NODE_ENV: "development",
        NEXT_PHASE: "phase-development-server",
        MOCK_MODE: "true",
      },
      "mock",
    ],
    [
      "development with MOCK_MODE=false remains server mode",
      { NODE_ENV: "development", MOCK_MODE: "false" },
      "server",
    ],
    [
      "development without MOCK_MODE remains server mode",
      { NODE_ENV: "development" },
      "server",
    ],
    [
      "production with MOCK_MODE=false remains server mode",
      { NODE_ENV: "production", MOCK_MODE: "false" },
      "server",
    ],
    [
      "production with empty MOCK_MODE remains server mode",
      { NODE_ENV: "production", MOCK_MODE: "" },
      "server",
    ],
    [
      "production without MOCK_MODE remains server mode",
      { NODE_ENV: "production" },
      "server",
    ],
    [
      "Edge runtime with actual development phase uses mock mode",
      {
        NODE_ENV: "development",
        NEXT_PHASE: "phase-development-server",
        NEXT_RUNTIME: "edge",
        MOCK_MODE: "true",
      },
      "mock",
    ],
  ] as const)("%s", (_label, input, mode) => {
    expect(resolveRuntimeMode(input)).toBe(mode);
  });

  test("rejects production with MOCK_MODE=true", () => {
    expect(() =>
      resolveRuntimeMode({ NODE_ENV: "production", MOCK_MODE: "true" }),
    ).toThrow(MOCK_MODE_PRODUCTION_ERROR);
  });

  test.each(["TRUE", "1", "yes", " "])(
    "rejects non-empty unsupported production MOCK_MODE value %j",
    (MOCK_MODE) => {
      expect(() =>
        resolveRuntimeMode({ NODE_ENV: "production", MOCK_MODE }),
      ).toThrow(MOCK_MODE_INVALID_PRODUCTION_ERROR);
    },
  );

  test.each([
    ["production build phase", "phase-production-build"],
    ["production server phase", "phase-production-server"],
    ["missing phase", undefined],
    ["unknown phase", "phase-other"],
  ])("refuses MOCK_MODE=true during %s", (_label, NEXT_PHASE) => {
    expect(() =>
      resolveRuntimeMode({
        NODE_ENV: "development",
        MOCK_MODE: "true",
        NEXT_PHASE,
      }),
    ).toThrow(MOCK_MODE_DEVELOPMENT_PHASE_ERROR);
  });

  test("blocks backend services only in development mock mode", () => {
    expect(() =>
      assertBackendServicesAvailable({
        NODE_ENV: "development",
        MOCK_MODE: "true",
        NEXT_PHASE: "phase-development-server",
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
    vi.stubEnv("NEXT_PHASE", "phase-development-server");
    vi.stubEnv("MOCK_MODE", "true");
    const loaded = await import("./mock-mode");
    expect(loaded.resolveRuntimeMode(process.env)).toBe("mock");

    vi.stubEnv("MOCK_MODE", "false");
    expect(loaded.resolveRuntimeMode(process.env)).toBe("server");

    vi.stubEnv("MOCK_MODE", "TRUE");
    expect(loaded.resolveRuntimeMode(process.env)).toBe("server");

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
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
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    vi.stubEnv("MOCK_MODE", " true ");
    expect(reloaded.resolveRuntimeMode(process.env)).toBe("server");
  });
});
