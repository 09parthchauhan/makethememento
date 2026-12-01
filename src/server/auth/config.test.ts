import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));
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
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));

// The first load of next-auth and the service SDKs can take several seconds
// on a busy machine; later imports reuse Node's module cache.
beforeAll(async () => {
  await import("./config");
}, 30_000);

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXTAUTH_URL", "https://attacker.invalid");
});

describe("auth configuration from the environment", () => {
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
});
