import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  ForbiddenError,
  MfaRequiredError,
  UnauthenticatedError,
} from "./errors";
import type * as SessionStoreModule from "./session-store";
import { PRIVILEGED_SESSION_MAX_AGE_SECONDS } from "./session-store";

vi.mock("server-only", () => ({}));

const mockState = vi.hoisted(() => ({
  cookieMap: new Map<string, string>(),
  sessionContext: null as null | {
    customer: {
      id: string;
      email: string;
      name: string | null;
      emailVerified: Date | null;
    };
    session: {
      expires: Date;
      createdAt: Date;
      twoFactorVerifiedAt: Date | null;
    };
    admin: {
      id: string;
      role: "admin" | "staff";
      updatedAt: Date;
      twoFactorEnabledAt: Date | null;
    } | null;
    now: Date;
  },
}));

// The real env module, loaded while the removed off-switches are still set in
// the process environment: they must have no effect on the guards.
vi.mock("@/lib/env", async (importOriginal) => {
  const { loadRealEnvModule } = await import("../../../tests/support/real-env");
  return loadRealEnvModule(importOriginal, {
    ADMIN_MFA_ENFORCED: "false",
    TWO_FACTOR_ALLOW_LEGACY_V1: "true",
  });
});

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mockState.cookieMap.has(name)
        ? { name, value: mockState.cookieMap.get(name) ?? "" }
        : undefined,
    getAll: () =>
      [...mockState.cookieMap.entries()].map(([name, value]) => ({
        name,
        value,
      })),
  }),
}));

vi.mock("@/server/db/client", () => ({
  withDbActor: async (_actor: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    fn({}),
}));

vi.mock("./session-store", async () => {
  const actual =
    await vi.importActual<typeof SessionStoreModule>("./session-store");
  return {
    ...actual,
    loadSessionContext: async () => mockState.sessionContext,
  };
});

import {
  hasFreshMfaVerification,
  requireAdmin,
  requireCustomer,
  requirePrivilegedIdentity,
  requireStaffOrAdmin,
  requireVerifiedAdminIdentity,
  resolveStaffOrAdminAccess,
} from "./guards";
import { generateToken } from "./tokens";

const SESSION_COOKIE = "__Secure-next-auth.session-token";
const BASE_NOW = new Date("2026-12-30T12:00:00.000Z");

function makeContext(overrides?: {
  role?: "admin" | "staff";
  adminNull?: boolean;
  adminUpdatedAt?: Date;
  twoFactorEnabledAt?: Date | null;
  sessionCreatedAt?: Date;
  sessionExpires?: Date;
  twoFactorVerifiedAt?: Date | null;
  now?: Date;
}) {
  return {
    customer: {
      id: "00000000-0000-4000-8000-000000000001",
      email: "admin@example.test",
      name: "Admin",
      emailVerified: BASE_NOW,
    },
    session: {
      expires:
        overrides?.sessionExpires ??
        new Date(BASE_NOW.getTime() + 60 * 60 * 1000),
      createdAt:
        overrides?.sessionCreatedAt ??
        new Date(BASE_NOW.getTime() - 10 * 60 * 1000),
      twoFactorVerifiedAt:
        overrides?.twoFactorVerifiedAt === undefined
          ? new Date(BASE_NOW.getTime() - 5 * 60 * 1000)
          : overrides.twoFactorVerifiedAt,
    },
    admin: overrides?.adminNull
      ? null
      : {
          id: "00000000-0000-4000-8000-000000000099",
          role: overrides?.role ?? "admin",
          updatedAt:
            overrides?.adminUpdatedAt ??
            new Date(BASE_NOW.getTime() - 24 * 60 * 60 * 1000),
          twoFactorEnabledAt:
            overrides?.twoFactorEnabledAt === undefined
              ? new Date(BASE_NOW.getTime() - 20 * 60 * 60 * 1000)
              : overrides.twoFactorEnabledAt,
        },
    now: overrides?.now ?? BASE_NOW,
  };
}

beforeEach(() => {
  mockState.cookieMap.clear();
  mockState.sessionContext = null;
});

describe("hasFreshMfaVerification", () => {
  test("accepts enrolled, verified, fresh MFA state", () => {
    expect(hasFreshMfaVerification(makeContext())).toBe(true);
  });

  test("rejects unenrolled, null, future, pre-session, pre-update, and expired MFA timestamps", () => {
    expect(
      hasFreshMfaVerification(makeContext({ twoFactorEnabledAt: null })),
    ).toBe(false);
    expect(
      hasFreshMfaVerification(makeContext({ twoFactorVerifiedAt: null })),
    ).toBe(false);
    expect(
      hasFreshMfaVerification(
        makeContext({
          twoFactorVerifiedAt: new Date(BASE_NOW.getTime() + 1000),
        }),
      ),
    ).toBe(false);
    expect(
      hasFreshMfaVerification(
        makeContext({
          twoFactorVerifiedAt: new Date(BASE_NOW.getTime() - 15 * 60 * 1000),
          sessionCreatedAt: new Date(BASE_NOW.getTime() - 10 * 60 * 1000),
        }),
      ),
    ).toBe(false);
    expect(
      hasFreshMfaVerification(
        makeContext({
          twoFactorVerifiedAt: new Date(
            BASE_NOW.getTime() - 25 * 60 * 60 * 1000,
          ),
          adminUpdatedAt: new Date(BASE_NOW.getTime() - 24 * 60 * 60 * 1000),
        }),
      ),
    ).toBe(false);
    expect(
      hasFreshMfaVerification(
        makeContext({
          twoFactorVerifiedAt: new Date(
            BASE_NOW.getTime() - PRIVILEGED_SESSION_MAX_AGE_SECONDS * 1000,
          ),
          sessionCreatedAt: new Date(
            BASE_NOW.getTime() -
              (PRIVILEGED_SESSION_MAX_AGE_SECONDS + 60) * 1000,
          ),
        }),
      ),
    ).toBe(false);
  });
});

describe("guards MFA enforcement", () => {
  test("denies anonymous and customer requests", async () => {
    await expect(requireStaffOrAdmin()).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );

    mockState.cookieMap.set(SESSION_COOKIE, generateToken());
    mockState.sessionContext = makeContext({ adminNull: true });
    await expect(requireStaffOrAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requireCustomer()).resolves.toMatchObject({
      customerId: "00000000-0000-4000-8000-000000000001",
    });
  });

  test("denies unenrolled and unverified admin/staff by default", async () => {
    mockState.cookieMap.set(SESSION_COOKIE, generateToken());
    mockState.sessionContext = makeContext({
      twoFactorEnabledAt: null,
      twoFactorVerifiedAt: null,
    });
    await expect(requireStaffOrAdmin()).rejects.toBeInstanceOf(
      MfaRequiredError,
    );
    await expect(requireAdmin()).rejects.toBeInstanceOf(MfaRequiredError);

    mockState.sessionContext = makeContext({ twoFactorVerifiedAt: null });
    await expect(requireStaffOrAdmin()).rejects.toMatchObject({
      code: "mfa_required",
      enrolled: true,
    });
    // Pre-MFA guard still allows identity resolution strictly for /admin/mfa.
    await expect(requirePrivilegedIdentity()).resolves.toMatchObject({
      mfaEnrolled: true,
      twoFactorVerified: false,
    });
  });

  test("allows verified admin and read-only verified staff; blocks staff mutations", async () => {
    mockState.cookieMap.set(SESSION_COOKIE, generateToken());
    mockState.sessionContext = makeContext({ role: "admin" });
    await expect(requireAdmin()).resolves.toMatchObject({
      role: "admin",
      twoFactorVerified: true,
    });

    mockState.sessionContext = makeContext({ role: "staff" });
    await expect(requireStaffOrAdmin()).resolves.toMatchObject({
      role: "staff",
      twoFactorVerified: true,
    });
    await expect(requireAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  test("a leftover ADMIN_MFA_ENFORCED=false cannot disable enforcement", async () => {
    const envModule = await import("@/lib/env");
    expect(envModule.env).not.toHaveProperty("ADMIN_MFA_ENFORCED");
    expect(envModule.env).not.toHaveProperty("TWO_FACTOR_ALLOW_LEGACY_V1");
    mockState.cookieMap.set(SESSION_COOKIE, generateToken());
    mockState.sessionContext = makeContext({ twoFactorVerifiedAt: null });
    await expect(resolveStaffOrAdminAccess()).rejects.toBeInstanceOf(
      MfaRequiredError,
    );
    await expect(requireStaffOrAdmin()).rejects.toBeInstanceOf(
      MfaRequiredError,
    );
    await expect(requireVerifiedAdminIdentity()).rejects.toBeInstanceOf(
      MfaRequiredError,
    );
  });

  test("requireVerifiedAdminIdentity refuses staff and accepts verified admin", async () => {
    mockState.cookieMap.set(SESSION_COOKIE, generateToken());
    mockState.sessionContext = makeContext({ role: "staff" });
    await expect(requireVerifiedAdminIdentity()).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    mockState.sessionContext = makeContext({ role: "admin" });
    await expect(requireVerifiedAdminIdentity()).resolves.toMatchObject({
      role: "admin",
      mfaEnrolled: true,
      twoFactorVerified: true,
      email: "admin@example.test",
    });
  });

  test("enforces 12-hour privileged session limit even with fresh MFA", async () => {
    mockState.cookieMap.set(SESSION_COOKIE, generateToken());
    mockState.sessionContext = makeContext({
      sessionCreatedAt: new Date(
        BASE_NOW.getTime() - (PRIVILEGED_SESSION_MAX_AGE_SECONDS + 1) * 1000,
      ),
      twoFactorVerifiedAt: new Date(BASE_NOW.getTime() - 60_000),
    });
    await expect(requireStaffOrAdmin()).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
  });
});
