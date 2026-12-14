import { afterEach, expect, test, vi } from "vitest";

import { register } from "./instrumentation";

vi.mock("@/lib/env", () => {
  throw new Error("Invalid server environment variables: DATABASE_URL");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("terminates a Node server when startup validation fails", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`process-exit:${code}`);
  });
  await expect(register()).rejects.toThrow("process-exit:1");
});

test("does not load Node-only configuration in another runtime", async () => {
  vi.stubEnv("NEXT_RUNTIME", "edge");
  await expect(register()).resolves.toBeUndefined();
});

test("validates only public configuration in development mock mode", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PHASE", "phase-development-server");
  vi.stubEnv("MOCK_MODE", "true");
  const exit = vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("unexpected process exit");
  });
  const error = vi.spyOn(console, "error").mockImplementation(() => {});

  await expect(register()).resolves.toBeUndefined();
  expect(exit).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});

test("fails startup with a clear message when production enables mock mode", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("MOCK_MODE", "true");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`process-exit:${code}`);
  });

  await expect(register()).rejects.toThrow("process-exit:1");
  expect(error).toHaveBeenCalledWith(
    "MOCK_MODE=true is prohibited when NODE_ENV=production.",
  );
});

test("rejects production mock mode in the Edge runtime without loading server config", async () => {
  vi.stubEnv("NEXT_RUNTIME", "edge");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("MOCK_MODE", "true");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});

  await expect(register()).rejects.toThrow(
    "MOCK_MODE=true is prohibited when NODE_ENV=production.",
  );
  expect(error).toHaveBeenCalledWith(
    "MOCK_MODE=true is prohibited when NODE_ENV=production.",
  );
});

test("rejects Edge mock mode when the resolved phase is not the development server", async () => {
  vi.stubEnv("NEXT_RUNTIME", "edge");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PHASE", "phase-production-server");
  vi.stubEnv("MOCK_MODE", "true");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});

  await expect(register()).rejects.toThrow(
    "MOCK_MODE=true is only allowed during the Next.js development server phase.",
  );
  expect(error).toHaveBeenCalledWith(
    "MOCK_MODE=true is only allowed during the Next.js development server phase.",
  );
});

test("cached instrumentation evaluates the current environment on every registration", async () => {
  vi.stubEnv("NEXT_RUNTIME", "edge");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PHASE", "phase-development-server");
  vi.stubEnv("MOCK_MODE", "true");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});

  await expect(register()).resolves.toBeUndefined();

  vi.stubEnv("MOCK_MODE", "false");
  await expect(register()).resolves.toBeUndefined();

  vi.stubEnv("MOCK_MODE", "TRUE");
  await expect(register()).resolves.toBeUndefined();

  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PHASE", "phase-production-server");
  vi.stubEnv("MOCK_MODE", "true");
  await expect(register()).rejects.toThrow(
    "MOCK_MODE=true is prohibited when NODE_ENV=production.",
  );

  vi.stubEnv("MOCK_MODE", "false");
  await expect(register()).resolves.toBeUndefined();
  expect(error).toHaveBeenCalledTimes(1);
  expect(error).toHaveBeenCalledWith(
    "MOCK_MODE=true is prohibited when NODE_ENV=production.",
  );
});
