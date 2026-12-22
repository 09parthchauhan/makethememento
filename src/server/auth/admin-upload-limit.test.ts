import { describe, expect, test, vi } from "vitest";

import {
  ADMIN_UPLOAD_LIMIT,
  createAdminUploadLimiter,
  createUpstashLimiter,
  type Limiter,
} from "./rate-limit";

const adminUserId = "11111111-1111-4111-8111-111111111111";
const secret = "verification-only-secret-with-enough-length";

function limiterReturning(result: Awaited<ReturnType<Limiter["limit"]>>) {
  return { limit: vi.fn(async () => result) };
}

describe("admin upload limiter", () => {
  test("limit is 30 uploads per 10 minutes", () => {
    expect(ADMIN_UPLOAD_LIMIT).toEqual({ requests: 30, window: "10 m" });
  });

  test("allows when the limiter succeeds, keyed by an HMAC of the admin id", async () => {
    const limiter = limiterReturning({ success: true });
    const check = createAdminUploadLimiter({ limiter, secret });
    expect(await check(adminUserId)).toBe("allowed");
    const [key] = limiter.limit.mock.calls[0] as unknown as [string];
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain(adminUserId);
  });

  test("refuses when the limit is reached", async () => {
    const check = createAdminUploadLimiter({
      limiter: limiterReturning({ success: false }),
      secret,
    });
    expect(await check(adminUserId)).toBe("limited");
  });

  test("fails closed on timeout or error", async () => {
    const timeout = createAdminUploadLimiter({
      limiter: limiterReturning({ success: true, reason: "timeout" }),
      secret,
    });
    expect(await timeout(adminUserId)).toBe("unavailable");
    const failing = createAdminUploadLimiter({
      limiter: { limit: vi.fn(async () => Promise.reject(new Error("down"))) },
      secret,
    });
    expect(await failing(adminUserId)).toBe("unavailable");
  });

  test("building the Upstash limiter contacts nothing", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const limiter = createUpstashLimiter({
      url: "https://redis.invalid",
      token: "verification-only-redis",
      prefix: "mm:rl:admin-upload",
      ...ADMIN_UPLOAD_LIMIT,
    });
    expect(typeof limiter.limit).toBe("function");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
