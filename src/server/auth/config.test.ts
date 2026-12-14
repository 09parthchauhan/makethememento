import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import { generateToken } from "./tokens";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));
const resendFactory = vi.hoisted(() => vi.fn());
const redisFactory = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({ Resend: resendFactory }));
vi.mock("@upstash/redis", () => ({ Redis: redisFactory }));
vi.mock("@/lib/env", () => ({
  env: {
    APP_URL: "https://store.invalid",
    AUTH_SECRET: "verification-only-auth-not-a-real-secret",
    AUTH_GOOGLE_ID: "verification-only-google-id",
    AUTH_GOOGLE_SECRET: "verification-only-google-secret",
    EMAIL_API_KEY: "verification-only-email",
    EMAIL_FROM: "Verification <no-reply@email.invalid>",
    UPSTASH_REDIS_REST_URL: "https://redis.invalid",
    UPSTASH_REDIS_REST_TOKEN: "verification-only-redis",
  },
}));
const withDbActor = vi.fn(async () => ({
  adminEmail: false,
  deletedCustomer: false,
}));
vi.mock("@/server/db/client", () => ({ withDbActor }));
// The request's cookies, in arrival order, as next/headers exposes them.
let jar: { name: string; value: string }[] = [];
const cookieGet = vi.fn((name: string) => jar.find((c) => c.name === name));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ get: cookieGet, getAll: () => jar })),
}));
const SESSION_COOKIE = "__Secure-next-auth.session-token";

// The first load of next-auth and the service SDKs can take several seconds
// on a busy machine; later imports reuse Node's module cache.
beforeAll(async () => {
  await import("./config");
}, 30_000);

beforeEach(() => {
  jar = [];
  vi.resetModules();
  vi.stubEnv("NEXTAUTH_URL", "https://attacker.invalid");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("auth configuration from the environment", () => {
  test("initializes complete Auth.js configuration in mock mode without service clients", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PHASE", "phase-development-server");
    vi.stubEnv("MOCK_MODE", "true");
    resendFactory.mockClear();
    redisFactory.mockClear();
    vi.resetModules();

    const { authOptions } = await import("./config");

    expect(authOptions.providers.map((provider) => provider.id)).toEqual([
      "google",
      "email",
    ]);
    expect(authOptions.adapter).toBeDefined();
    expect(resendFactory).not.toHaveBeenCalled();
    expect(redisFactory).not.toHaveBeenCalled();
    expect(withDbActor).not.toHaveBeenCalled();
  });

  test("derives NEXTAUTH_URL from APP_URL so links never follow the Host header", async () => {
    await import("./config");
    expect(process.env.NEXTAUTH_URL).toBe("https://store.invalid");
  });

  test("uses AUTH_SECRET and secure cookies for an https APP_URL", async () => {
    const { authOptions } = await import("./config");
    expect(authOptions.secret).toBe("verification-only-auth-not-a-real-secret");
    expect(authOptions.cookies?.sessionToken?.name).toBe(
      "__Secure-next-auth.session-token",
    );
  });

  test("does not contact any service when loaded", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await import("./config");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(withDbActor).not.toHaveBeenCalled();
  });

  test("runs sign-in checks as the system actor", async () => {
    const { authOptions } = await import("./config");
    await authOptions.callbacks?.signIn?.({
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        email: "a@example.test",
      },
      account: {
        type: "oauth",
        provider: "google",
        providerAccountId: "google-subject-1",
      },
      profile: { email: "a@example.test", email_verified: true } as never,
    });
    expect(withDbActor).toHaveBeenCalledWith(
      { kind: "system" },
      expect.any(Function),
    );
  });

  describe("Google sign-in while a session cookie is present", () => {
    const googleSignIn = async (googleEmail: string) => {
      const { authOptions } = await import("./config");
      return authOptions.callbacks?.signIn?.({
        user: { id: "google-subject-1", email: googleEmail },
        account: {
          type: "oauth",
          provider: "google",
          providerAccountId: "google-subject-1",
        },
        profile: { email: googleEmail, email_verified: true } as never,
      });
    };

    const victimSession = (expiresInMs: number) =>
      ({
        customer: { email: "victim@example.test" },
        session: { expires: new Date(Date.now() + expiresInMs) },
        now: new Date(),
      }) as never;

    test("without a cookie, looks nothing up and signs in as before", async () => {
      await expect(googleSignIn("a@example.test")).resolves.toBe(true);
      // Only the sign-in flags lookup runs; no session lookup.
      expect(withDbActor).toHaveBeenCalledTimes(1);
    });

    test("refuses when the live session belongs to a different customer", async () => {
      jar = [{ name: SESSION_COOKIE, value: generateToken() }];
      withDbActor.mockResolvedValueOnce(victimSession(60_000));
      await expect(googleSignIn("a@example.test")).resolves.toBe(false);
      expect(withDbActor).toHaveBeenCalledWith(
        { kind: "system" },
        expect.any(Function),
      );
    });

    test("treats an expired session as none and signs in as before", async () => {
      jar = [{ name: SESSION_COOKIE, value: generateToken() }];
      withDbActor.mockResolvedValueOnce(victimSession(-60_000));
      await expect(googleSignIn("a@example.test")).resolves.toBe(true);
    });

    // Auth.js rebuilds the session token from every cookie whose name merely
    // starts with the session cookie name. A token the framework would use
    // must therefore also be the one this check looks up.
    test.each([
      ["only a .0 chunk", (t: string) => [[`${SESSION_COOKIE}.0`, t]]],
      [
        "chunks split across .0 and .1",
        (t: string) => [
          [`${SESSION_COOKIE}.0`, t.slice(0, 20)],
          [`${SESSION_COOKIE}.1`, t.slice(20)],
        ],
      ],
      [
        "chunks arriving out of order",
        (t: string) => [
          [`${SESSION_COOKIE}.1`, t.slice(20)],
          [`${SESSION_COOKIE}.0`, t.slice(0, 20)],
        ],
      ],
      [
        "any other cookie sharing the prefix",
        (t: string) => [[`${SESSION_COOKIE}x`, t]],
      ],
    ])(
      "refuses a different customer when the token arrives as %s",
      async (_label, cookiesFor) => {
        jar = cookiesFor(generateToken()).map(([name = "", value = ""]) => ({
          name,
          value,
        }));
        withDbActor.mockResolvedValueOnce(victimSession(60_000));
        await expect(googleSignIn("a@example.test")).resolves.toBe(false);
      },
    );
  });
});
