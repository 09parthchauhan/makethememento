import { afterEach, describe, expect, test, vi } from "vitest";

import {
  clientIp,
  createEmailSignInLimiter,
  createUpstashLimiters,
  type Limiter,
  type LimitResult,
} from "./rate-limit";

const SECRET = "verification-only-auth-not-a-real-secret";

afterEach(() => {
  vi.unstubAllEnvs();
});

function fakeLimiter(result: LimitResult | Error = { success: true }) {
  const keys: string[] = [];
  const limiter: Limiter = {
    limit: vi.fn(async (key: string) => {
      keys.push(key);
      if (result instanceof Error) throw result;
      return result;
    }),
  };
  return { keys, limiter };
}

function setup(
  email: LimitResult | Error = { success: true },
  ip: LimitResult | Error = { success: true },
) {
  const perEmail = fakeLimiter(email);
  const perIp = fakeLimiter(ip);
  const check = createEmailSignInLimiter({
    perEmail: perEmail.limiter,
    perIp: perIp.limiter,
    secret: SECRET,
  });
  return { check, perEmail, perIp };
}

describe("email sign-in rate limit", () => {
  test("blocks rate-limit operations in development mock mode", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PHASE", "phase-development-server");
    vi.stubEnv("MOCK_MODE", "true");
    const { check } = setup();

    await expect(
      check({ email: "someone@example.test", ip: "203.0.113.7" }),
    ).rejects.toThrow(
      "Backend services are unavailable while MOCK_MODE=true in development.",
    );
    const limiters = createUpstashLimiters({
      url: "https://redis.invalid",
      token: "fake",
    });
    expect(() => limiters.perEmail.limit("synthetic-key")).toThrow(
      "Backend services are unavailable while MOCK_MODE=true in development.",
    );
  });

  test("allows a request when both the email and IP limits allow it", async () => {
    const { check } = setup();
    await expect(
      check({ email: "someone@example.test", ip: "203.0.113.7" }),
    ).resolves.toBe("allowed");
  });

  test("limits a request when the email limit is exceeded", async () => {
    const { check } = setup({ success: false });
    await expect(
      check({ email: "someone@example.test", ip: "203.0.113.7" }),
    ).resolves.toBe("limited");
  });

  test("limits a request when the IP limit is exceeded", async () => {
    const { check } = setup({ success: true }, { success: false });
    await expect(
      check({ email: "someone@example.test", ip: "203.0.113.7" }),
    ).resolves.toBe("limited");
  });

  test("refuses when the limiter times out instead of letting requests through", async () => {
    const { check } = setup({ success: true, reason: "timeout" });
    await expect(
      check({ email: "someone@example.test", ip: "203.0.113.7" }),
    ).resolves.toBe("unavailable");
  });

  test("refuses when the limiter fails", async () => {
    const { check } = setup({ success: true }, new Error("redis down"));
    await expect(
      check({ email: "someone@example.test", ip: "203.0.113.7" }),
    ).resolves.toBe("unavailable");
  });

  test("keys are keyed hashes that never contain the email or IP", async () => {
    const { check, perEmail, perIp } = setup();
    await check({ email: "someone@example.test", ip: "203.0.113.7" });
    const [emailKey] = perEmail.keys;
    const [ipKey] = perIp.keys;
    expect(emailKey).toMatch(/^[0-9a-f]{64}$/);
    expect(ipKey).toMatch(/^[0-9a-f]{64}$/);
    expect(emailKey).not.toContain("someone");
    expect(ipKey).not.toContain("203.0.113.7");
  });

  test("counts the same email in any letter case against one limit", async () => {
    const { check, perEmail } = setup();
    await check({ email: "Someone@Example.Test", ip: "203.0.113.7" });
    await check({ email: " someone@example.test ", ip: "203.0.113.8" });
    expect(perEmail.keys[0]).toBe(perEmail.keys[1]);
  });

  test("puts requests without a known IP in one shared bucket", async () => {
    const { check, perIp } = setup();
    await check({ email: "a@example.test", ip: null });
    await check({ email: "b@example.test", ip: null });
    expect(perIp.keys[0]).toBe(perIp.keys[1]);
  });
});

describe("clientIp", () => {
  test("prefers the hosting proxy's x-vercel-forwarded-for over any chain", () => {
    expect(
      clientIp(
        new Headers({
          "x-vercel-forwarded-for": "203.0.113.7",
          "x-forwarded-for": "192.0.2.66, 198.51.100.1",
          "x-real-ip": "192.0.2.67",
        }),
      ),
    ).toBe("203.0.113.7");
  });

  test("uses the last x-forwarded-for hop, which the proxy appended", () => {
    expect(
      clientIp(new Headers({ "x-forwarded-for": "203.0.113.7, 198.51.100.1" })),
    ).toBe("198.51.100.1");
  });

  test("ignores addresses a client prepends to a forwarded chain", () => {
    const chain = (spoofed: string) =>
      clientIp(
        new Headers({
          "x-forwarded-for": `${spoofed}, ${spoofed}, 198.51.100.9`,
        }),
      );
    expect(chain("192.0.2.1")).toBe("198.51.100.9");
    expect(chain("192.0.2.2")).toBe("198.51.100.9");
  });

  test("accepts a single address and trims whitespace", () => {
    expect(
      clientIp(new Headers({ "x-forwarded-for": "  2001:db8::1  " })),
    ).toBe("2001:db8::1");
  });

  test("falls back to x-real-ip only when no forwarded header exists", () => {
    expect(clientIp(new Headers({ "x-real-ip": "2001:db8::1" }))).toBe(
      "2001:db8::1",
    );
  });

  test.each([
    [{}],
    [{ "x-forwarded-for": "not-an-ip" }],
    [{ "x-real-ip": "" }],
    [{ "x-vercel-forwarded-for": "not-an-ip" }],
    // A malformed last hop is never replaced by an earlier, client-supplied one.
    [{ "x-forwarded-for": "203.0.113.7, not-an-ip" }],
    [{ "x-forwarded-for": "203.0.113.7, " }],
    [{ "x-forwarded-for": "203.0.113.7,," }],
    [{ "x-forwarded-for": "203.0.113.7:8080" }],
    [{ "x-forwarded-for": "203.0.113.7 198.51.100.1" }],
    [{ "x-forwarded-for": "203.0.113.7, ", "x-real-ip": "192.0.2.67" }],
    // An invalid proxy header does not fall through to spoofable ones.
    [
      {
        "x-vercel-forwarded-for": "not-an-ip",
        "x-forwarded-for": "203.0.113.7",
      },
    ],
  ])("returns null without a valid address (%j)", (headers) => {
    expect(clientIp(new Headers(headers))).toBeNull();
  });
});

describe("createUpstashLimiters", () => {
  test("builds both limiters without contacting Redis", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const limiters = createUpstashLimiters({
      url: "https://redis.invalid",
      token: "verification-only-redis",
    });
    expect(typeof limiters.perEmail.limit).toBe("function");
    expect(typeof limiters.perIp.limit).toBe("function");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
