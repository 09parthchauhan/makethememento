import { beforeEach, describe, expect, test, vi } from "vitest";

import type * as AdminMfaModule from "@/server/services/admin-mfa";

const guards = vi.hoisted(() => ({
  requirePrivilegedIdentity: vi.fn(),
  requireVerifiedAdminIdentity: vi.fn(),
}));
const svc = vi.hoisted(() => ({
  startAdminMfaEnrollment: vi.fn(),
  confirmAdminMfaEnrollment: vi.fn(),
  verifyAdminMfa: vi.fn(),
  resetOwnAdminMfa: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/server/auth/guards", () => guards);
vi.mock("@/server/services/admin-mfa", async () => {
  const actual = await vi.importActual<typeof AdminMfaModule>(
    "@/server/services/admin-mfa",
  );
  return { ...actual, ...svc };
});

import {
  ForbiddenError,
  MfaRequiredError,
  UnauthenticatedError,
} from "@/server/auth/errors";
import { AdminMfaError } from "@/server/services/admin-mfa";

import { POST as confirmPost } from "./confirm/route";
import { POST as enrollPost } from "./enroll/route";
import { POST as resetPost } from "./reset/route";
import { POST as verifyPost } from "./verify/route";

const identity = {
  role: "admin" as const,
  adminUserId: "00000000-0000-4000-8000-000000000010",
  customerId: "00000000-0000-4000-8000-000000000020",
  email: "admin@example.test",
  sessionTokenHash: "a".repeat(64),
  actor: {
    kind: "admin" as const,
    adminUserId: "00000000-0000-4000-8000-000000000010",
  },
  mfaEnrolled: false,
  twoFactorVerified: false,
};

function postJson(body: unknown, origin = "https://store.invalid") {
  return new Request("https://store.invalid/api/admin/mfa", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  guards.requirePrivilegedIdentity.mockResolvedValue(identity);
  guards.requireVerifiedAdminIdentity.mockResolvedValue(identity);
});

describe("MFA API routes", () => {
  test("enroll returns setup payload with no-store and enforces same-origin", async () => {
    svc.startAdminMfaEnrollment.mockResolvedValue({
      secret: "JBSWY3DPEHPK3PXP",
      otpauthUri: "otpauth://totp/test",
      expiresAt: "2026-12-30T12:15:00.000Z",
    });

    const badOrigin = await enrollPost(postJson({}, "https://evil.invalid"));
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.headers.get("cache-control")).toBe("no-store");

    const ok = await enrollPost(postJson({}));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
  });

  test("confirm rejects malformed OTP and forged client flags", async () => {
    const forged = await confirmPost(
      postJson({ code: "123456", twoFactorVerified: true }),
    );
    expect(forged.status).toBe(400);
    expect(forged.headers.get("cache-control")).toBe("no-store");
    expect(svc.confirmAdminMfaEnrollment).not.toHaveBeenCalled();

    const invalid = await confirmPost(postJson({ code: "123" }));
    expect(invalid.status).toBe(400);
  });

  test("verify maps rate limit to 429 and unavailable limiter to 503 with no-store", async () => {
    svc.verifyAdminMfa.mockRejectedValueOnce(new AdminMfaError("rate_limited"));
    const limited = await verifyPost(postJson({ code: "123456" }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("cache-control")).toBe("no-store");

    svc.verifyAdminMfa.mockRejectedValueOnce(
      new AdminMfaError("service_unavailable"),
    );
    const unavailable = await verifyPost(postJson({ code: "123456" }));
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("no-store");
  });

  test("reset uses single-lookup requireVerifiedAdminIdentity (denies anon, staff, and unverified)", async () => {
    guards.requireVerifiedAdminIdentity.mockRejectedValueOnce(
      new UnauthenticatedError(),
    );
    expect((await resetPost(postJson({ code: "123456" }))).status).toBe(401);

    guards.requireVerifiedAdminIdentity.mockRejectedValueOnce(
      new ForbiddenError(),
    );
    expect((await resetPost(postJson({ code: "123456" }))).status).toBe(403);

    guards.requireVerifiedAdminIdentity.mockRejectedValueOnce(
      new MfaRequiredError({ role: "admin", enrolled: true }),
    );
    const unverified = await resetPost(postJson({ code: "123456" }));
    expect(unverified.status).toBe(403);
    await expect(unverified.json()).resolves.toMatchObject({
      error: { code: "mfa_required" },
    });
    expect(svc.resetOwnAdminMfa).not.toHaveBeenCalled();
  });
});
