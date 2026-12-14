import { afterEach, expect, test, vi } from "vitest";

const resendFactory = vi.hoisted(() => vi.fn());
const redisFactory = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: resendFactory }));
vi.mock("@upstash/redis", () => ({ Redis: redisFactory }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.restoreAllMocks();
});

test("real Auth.js config import rejects mock-mode backend authentication", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PHASE", "phase-development-server");
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("MOCK_MODE", "true");

  await expect(import("./config")).rejects.toThrow(
    "Backend services are unavailable while MOCK_MODE=true in development.",
  );
  expect(resendFactory).not.toHaveBeenCalled();
  expect(redisFactory).not.toHaveBeenCalled();
});
