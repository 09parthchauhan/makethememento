import { afterEach, expect, test, vi } from "vitest";

import { register } from "./instrumentation";

vi.mock("@/lib/env", () => {
  throw new Error("Invalid server environment variables: DATABASE_URL");
});

afterEach(() => {
  vi.unstubAllEnvs();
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
