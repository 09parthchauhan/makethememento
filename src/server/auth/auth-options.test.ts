import type { Account, Profile, User } from "next-auth";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { DbTransaction } from "@/server/db/client";

import {
  createAuthOptions,
  sessionCookieName,
  type AuthOptionsDeps,
  type SignInFlags,
} from "./auth-options";
import { createAuthAdapter, type SystemRunner } from "./adapter";
import { EMAIL_LINK_MAX_AGE_SECONDS } from "./email";
import {
  SUPPRESSED_EMAIL_DELAY_MS,
  suppressedEmailDelay,
} from "./suppressed-delay";

const APP_URL = "http://127.0.0.1:3000";
const DAY = 24 * 60 * 60;

function deps(overrides: Partial<AuthOptionsDeps> = {}): AuthOptionsDeps {
  return {
    appUrl: APP_URL,
    secret: "verification-only-auth-not-a-real-secret",
    google: {
      clientId: "verification-only-google-id",
      clientSecret: "verification-only-google-secret",
    },
    emailFrom: "Store <no-reply@email.invalid>",
    adapter: createAuthAdapter(() => {
      throw new Error("no database in unit tests");
    }),
    sendSignInEmail: vi.fn(async () => {}),
    checkEmailSignIn: vi.fn(async () => "allowed" as const),
    requestIp: vi.fn(async () => "203.0.113.7"),
    signInFlags: vi.fn(async (): Promise<SignInFlags> => ({
      adminEmail: false,
      deletedCustomer: false,
    })),
    activeSessionEmail: vi.fn(async () => null),
    ...overrides,
  };
}

type SignInParams = Parameters<
  NonNullable<
    NonNullable<ReturnType<typeof createAuthOptions>["callbacks"]>["signIn"]
  >
>[0];

async function signIn(d: AuthOptionsDeps, params: SignInParams) {
  const callback = createAuthOptions(d).callbacks?.signIn;
  if (!callback) throw new Error("signIn callback missing");
  return callback(params);
}

const googleAccount: Account = {
  type: "oauth",
  provider: "google",
  providerAccountId: "google-subject-1",
};
const emailAccount: Account = {
  type: "email",
  provider: "email",
  providerAccountId: "someone@example.test",
};
const googleProfile = (overrides: Record<string, unknown> = {}): Profile =>
  ({
    sub: "google-subject-1",
    email: "Someone@Example.Test",
    email_verified: true,
    ...overrides,
  }) as Profile;
const person = (email = "someone@example.test"): User => ({
  id: "00000000-0000-4000-8000-000000000001",
  email,
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("auth options: configuration", () => {
  test("allows configuration construction but blocks auth operations in development mock mode", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PHASE", "phase-development-server");
    vi.stubEnv("MOCK_MODE", "true");
    const optionsDeps = deps();
    const options = createAuthOptions(optionsDeps);
    const callback = options.callbacks?.signIn;
    if (!callback) throw new Error("signIn callback missing");

    await expect(
      callback({
        user: person(),
        account: googleAccount,
        profile: googleProfile(),
      }),
    ).rejects.toThrow(
      "Backend services are unavailable while MOCK_MODE=true in development.",
    );
    expect(optionsDeps.signInFlags).not.toHaveBeenCalled();
  });

  test("blocks database-backed auth adapter calls in mock mode", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PHASE", "phase-development-server");
    vi.stubEnv("MOCK_MODE", "true");
    const run: SystemRunner = async <T>(
      _fn: (tx: DbTransaction) => Promise<T>,
    ): Promise<T> => {
      void _fn;
      throw new Error("The auth adapter runner must not be called.");
    };

    const adapter = createAuthAdapter(run);
    expect(() =>
      adapter.getUser("00000000-0000-4000-8000-000000000001"),
    ).toThrow(
      "Backend services are unavailable while MOCK_MODE=true in development.",
    );
  });

  test("offers only Google and email-link sign-in", () => {
    const ids = createAuthOptions(deps()).providers.map((p) => p.id);
    expect(ids).toEqual(["google", "email"]);
  });

  test("links Google to an existing customer, but never email-link sign-in", () => {
    const [google, email] = createAuthOptions(deps()).providers;
    expect(google?.options).toMatchObject({
      allowDangerousEmailAccountLinking: true,
    });
    expect(email).not.toHaveProperty("allowDangerousEmailAccountLinking");
    expect(email?.options).not.toHaveProperty(
      "allowDangerousEmailAccountLinking",
    );
  });

  test("email links expire after 15 minutes and are sent through the injected sender", async () => {
    const d = deps();
    const email = createAuthOptions(d).providers[1];
    expect(email).toMatchObject({ type: "email", maxAge: 15 * 60 });
    expect(EMAIL_LINK_MAX_AGE_SECONDS).toBe(15 * 60);
    if (email?.type !== "email") throw new Error("email provider missing");
    await email.sendVerificationRequest({
      identifier: "someone@example.test",
      url: `${APP_URL}/api/auth/callback/email?token=t`,
      expires: new Date(),
      provider: email,
      token: "t",
      theme: {},
    });
    expect(d.sendSignInEmail).toHaveBeenCalledWith({
      identifier: "someone@example.test",
      url: `${APP_URL}/api/auth/callback/email?token=t`,
    });
  });

  test("uses 30-day database sessions with generated 256-bit tokens", async () => {
    const { session } = createAuthOptions(deps());
    expect(session).toMatchObject({ strategy: "database", maxAge: 30 * DAY });
    expect(await session?.generateSessionToken?.()).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
  });

  test.each([
    [APP_URL, "next-auth.session-token", false],
    ["https://store.invalid", "__Secure-next-auth.session-token", true],
  ])("names and secures the session cookie for %s", (appUrl, name, secure) => {
    const options = createAuthOptions(deps({ appUrl }));
    expect(sessionCookieName(appUrl)).toBe(name);
    expect(options.useSecureCookies).toBe(secure);
    expect(options.cookies?.sessionToken).toEqual({
      name,
      options: { httpOnly: true, sameSite: "lax", path: "/", secure },
    });
  });

  test("logs error codes only, never metadata", () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const debugLog = vi.spyOn(console, "debug").mockImplementation(() => {});
    const { logger, debug } = createAuthOptions(deps());
    expect(debug).toBe(false);
    logger?.error?.("SIGNIN_EMAIL_ERROR", {
      error: new Error("someone@example.test"),
      providerId: "email",
    } as never);
    logger?.debug?.("adapter_getUserByEmail", {
      email: "someone@example.test",
    });
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorLog.mock.calls)).toContain("SIGNIN_EMAIL_ERROR");
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("someone");
    expect(debugLog).not.toHaveBeenCalled();
  });
});

describe("auth options: Google sign-in", () => {
  test("allows a verified Google email that matches the customer", async () => {
    await expect(
      signIn(deps(), {
        user: person(),
        account: googleAccount,
        profile: googleProfile(),
      }),
    ).resolves.toBe(true);
  });

  test.each([[false], [undefined], ["true"]])(
    "refuses when Google reports email_verified=%j",
    async (emailVerified) => {
      await expect(
        signIn(deps(), {
          user: person(),
          account: googleAccount,
          profile: googleProfile({ email_verified: emailVerified }),
        }),
      ).resolves.toBe(false);
    },
  );

  test("refuses a Google account linked to a customer with a different email", async () => {
    await expect(
      signIn(deps(), {
        user: person("admin@example.test"),
        account: googleAccount,
        profile: googleProfile({ email: "personal@example.test" }),
      }),
    ).resolves.toBe(false);
  });

  // In Auth.js v4's OAuth callback, `user` is the normalized Google profile
  // (id is Google's subject) unless this Google account is already linked.
  // It is never the customer behind the session cookie, so the session
  // customer must come from `activeSessionEmail`.
  describe("linking while a session cookie is present", () => {
    const unlinkedGoogleUser = (email = "Someone@Example.Test"): User => ({
      id: "google-subject-1",
      email,
    });
    const attempt = (d: AuthOptionsDeps, googleEmail?: string) =>
      signIn(d, {
        user: unlinkedGoogleUser(googleEmail),
        account: googleAccount,
        profile: googleProfile(googleEmail ? { email: googleEmail } : {}),
      });

    test("without a session, signs in as before and links nothing else", async () => {
      const d = deps({ activeSessionEmail: vi.fn(async () => null) });
      await expect(attempt(d)).resolves.toBe(true);
      expect(d.activeSessionEmail).toHaveBeenCalledTimes(1);
    });

    test("allows linking when the signed-in customer has the same email, ignoring case", async () => {
      const d = deps({
        activeSessionEmail: vi.fn(async () => "SOMEONE@example.test"),
      });
      await expect(attempt(d)).resolves.toBe(true);
    });

    test("refuses a verified Google email that differs from the signed-in customer", async () => {
      const d = deps({
        activeSessionEmail: vi.fn(async () => "victim@example.test"),
      });
      await expect(attempt(d, "attacker@example.test")).resolves.toBe(false);
      expect(d.signInFlags).not.toHaveBeenCalled();
    });

    test("refuses when the session lookup fails, without leaking details", async () => {
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
      const d = deps({
        activeSessionEmail: vi.fn(async () => {
          throw new Error("lookup failed for victim@example.test");
        }),
      });
      await expect(attempt(d)).resolves.toBe(false);
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain("victim");
    });

    test("does not consult the session for refused Google profiles", async () => {
      const d = deps();
      await expect(
        signIn(d, {
          user: unlinkedGoogleUser(),
          account: googleAccount,
          profile: googleProfile({ email_verified: false }),
        }),
      ).resolves.toBe(false);
      expect(d.activeSessionEmail).not.toHaveBeenCalled();
    });

    test("does not consult the session for email-link sign-in", async () => {
      const d = deps();
      await signIn(d, { user: person(), account: emailAccount });
      expect(d.activeSessionEmail).not.toHaveBeenCalled();
    });
  });

  test("refuses a deleted customer", async () => {
    const d = deps({
      signInFlags: vi.fn(async () => ({
        adminEmail: false,
        deletedCustomer: true,
      })),
    });
    await expect(
      signIn(d, {
        user: person(),
        account: googleAccount,
        profile: googleProfile(),
      }),
    ).resolves.toBe(false);
  });

  test("allows staff and admin emails and does not use the email rate limit", async () => {
    const d = deps({
      signInFlags: vi.fn(async () => ({
        adminEmail: true,
        deletedCustomer: false,
      })),
    });
    await expect(
      signIn(d, {
        user: person(),
        account: googleAccount,
        profile: googleProfile(),
      }),
    ).resolves.toBe(true);
    expect(d.checkEmailSignIn).not.toHaveBeenCalled();
  });
});

describe("auth options: email-link request", () => {
  const request = (d: AuthOptionsDeps, email = "someone@example.test") =>
    signIn(d, {
      user: { id: email, email },
      account: { ...emailAccount, providerAccountId: email },
      email: { verificationRequest: true },
    });
  const verifyRequestUrl = `${APP_URL}/api/auth/verify-request?provider=email&type=email`;

  test("allows a request within the rate limit, checked per email and IP", async () => {
    const d = deps();
    await expect(request(d)).resolves.toBe(true);
    expect(d.checkEmailSignIn).toHaveBeenCalledWith({
      email: "someone@example.test",
      ip: "203.0.113.7",
    });
  });

  test("redirects to a rate-limit error when limited", async () => {
    const d = deps({ checkEmailSignIn: vi.fn(async () => "limited" as const) });
    await expect(request(d)).resolves.toBe(
      `${APP_URL}/api/auth/error?error=RateLimited`,
    );
  });

  test("refuses with a generic error when the limiter is unavailable", async () => {
    const d = deps({
      checkEmailSignIn: vi.fn(async () => "unavailable" as const),
    });
    await expect(request(d)).resolves.toBe(
      `${APP_URL}/api/auth/error?error=EmailSignin`,
    );
  });

  test.each([
    ["a staff or admin email", { adminEmail: true, deletedCustomer: false }],
    ["a deleted customer", { adminEmail: false, deletedCustomer: true }],
  ])(
    "sends nothing for %s but shows the normal check-your-email page after a bounded delay",
    async (_label, flags) => {
      vi.useFakeTimers();
      try {
        const d = deps({ signInFlags: vi.fn(async () => flags) });
        let outcome: unknown = "pending";
        void request(d).then((value) => (outcome = value));

        await vi.advanceTimersByTimeAsync(SUPPRESSED_EMAIL_DELAY_MS.min - 1);
        expect(outcome).toBe("pending");
        await vi.advanceTimersByTimeAsync(
          SUPPRESSED_EMAIL_DELAY_MS.max - SUPPRESSED_EMAIL_DELAY_MS.min + 1,
        );
        expect(outcome).toBe(verifyRequestUrl);
        expect(d.sendSignInEmail).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  test("does not delay a normal request or a rate-limited one", async () => {
    vi.useFakeTimers();
    try {
      await expect(request(deps())).resolves.toBe(true);
      await expect(
        request(
          deps({ checkEmailSignIn: vi.fn(async () => "limited" as const) }),
        ),
      ).resolves.toBe(`${APP_URL}/api/auth/error?error=RateLimited`);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("suppressed email delay", () => {
  test("is small and bounded", () => {
    expect(SUPPRESSED_EMAIL_DELAY_MS.min).toBeGreaterThan(0);
    expect(SUPPRESSED_EMAIL_DELAY_MS.max).toBeGreaterThan(
      SUPPRESSED_EMAIL_DELAY_MS.min,
    );
    expect(SUPPRESSED_EMAIL_DELAY_MS.max).toBeLessThanOrEqual(1000);
  });

  test("waits exactly the jitter it draws from the inclusive bounds", async () => {
    vi.useFakeTimers();
    try {
      const pick = vi.fn(() => 400);
      let done = false;
      void suppressedEmailDelay(pick).then(() => (done = true));
      expect(pick).toHaveBeenCalledExactlyOnceWith(
        SUPPRESSED_EMAIL_DELAY_MS.min,
        SUPPRESSED_EMAIL_DELAY_MS.max + 1,
      );
      await vi.advanceTimersByTimeAsync(399);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([-1, 1001, Number.NaN, 2.5])(
    "never waits outside the bounds, even for a bad draw of %s",
    async (drawn) => {
      vi.useFakeTimers();
      try {
        let done = false;
        void suppressedEmailDelay(() => drawn).then(() => (done = true));
        await vi.advanceTimersByTimeAsync(SUPPRESSED_EMAIL_DELAY_MS.min - 1);
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(
          SUPPRESSED_EMAIL_DELAY_MS.max - SUPPRESSED_EMAIL_DELAY_MS.min + 1,
        );
        expect(done).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

describe("auth options: email-link callback", () => {
  const click = (d: AuthOptionsDeps) =>
    signIn(d, { user: person(), account: emailAccount });

  test("signs in a normal customer without using the rate limit", async () => {
    const d = deps();
    await expect(click(d)).resolves.toBe(true);
    expect(d.checkEmailSignIn).not.toHaveBeenCalled();
  });

  test.each([
    ["a staff or admin email", { adminEmail: true, deletedCustomer: false }],
    ["a deleted customer", { adminEmail: false, deletedCustomer: true }],
  ])("refuses %s", async (_label, flags) => {
    await expect(
      click(deps({ signInFlags: vi.fn(async () => flags) })),
    ).resolves.toBe(false);
  });
});

test("refuses any other provider", async () => {
  await expect(
    signIn(deps(), {
      user: person(),
      account: { type: "oauth", provider: "github", providerAccountId: "1" },
    }),
  ).resolves.toBe(false);
});

test("refuses, without leaking details, when a sign-in check fails", async () => {
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  const d = deps({
    signInFlags: vi.fn(async () => {
      throw new Error("lookup failed for someone@example.test");
    }),
  });
  await expect(
    signIn(d, {
      user: person(),
      account: googleAccount,
      profile: googleProfile(),
    }),
  ).resolves.toBe(false);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain("someone");
});
