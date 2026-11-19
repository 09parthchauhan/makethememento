import { describe, expect, test } from "vitest";

import {
  createContentSecurityPolicy,
  getSecurityHeaders,
} from "./security-headers";

describe("security policy", () => {
  test("restricts production scripts to self and the per-request nonce", () => {
    const policy = createContentSecurityPolicy("testnonce123");
    expect(policy).toContain(
      "script-src 'self' 'nonce-testnonce123' 'strict-dynamic'",
    );
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("upgrade-insecure-requests");
  });

  test("keeps the fallback CSP restrictive when no nonce is provided", () => {
    expect(createContentSecurityPolicy()).toContain("script-src 'self';");
    expect(createContentSecurityPolicy()).not.toContain("nonce-undefined");
  });

  test("permits development HMR without weakening production", () => {
    const development = createContentSecurityPolicy("testnonce123", true);
    expect(development).toContain("'unsafe-eval'");
    expect(development).toContain("ws://127.0.0.1:*");
    expect(development).not.toContain("upgrade-insecure-requests");
  });

  test("rejects a nonce that could inject extra directives", () => {
    expect(() => createContentSecurityPolicy("bad'; script-src *;")).toThrow(
      "Invalid CSP nonce",
    );
  });

  test("sets production HSTS, frame protection, referrer policy, and CSP", () => {
    const headers = Object.fromEntries(
      getSecurityHeaders().map(({ key, value }) => [key, value]),
    );
    expect(headers["Strict-Transport-Security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["Content-Security-Policy"]).toContain("default-src 'self'");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
  });

  test("does not persist HSTS for local HTTP development", () => {
    expect(
      getSecurityHeaders(true).some(
        ({ key }) => key === "Strict-Transport-Security",
      ),
    ).toBe(false);
  });
});
