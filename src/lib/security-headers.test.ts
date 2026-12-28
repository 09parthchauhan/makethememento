import { describe, expect, test } from "vitest";

import {
  createContentSecurityPolicy,
  getSecurityHeaders,
} from "./security-headers";

function directives(policy: string): Map<string, string> {
  return new Map(
    policy
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part): [string, string] => {
        const [name = "", ...sources] = part.split(/\s+/);
        return [name, sources.join(" ")];
      }),
  );
}

const policies = {
  production: createContentSecurityPolicy("testnonce123"),
  productionFallback: createContentSecurityPolicy(),
  development: createContentSecurityPolicy("testnonce123", true),
  developmentFallback: createContentSecurityPolicy(undefined, true),
};

describe("form-action", () => {
  test.each(Object.entries(policies))(
    "allows only self and the Google OAuth origin (%s)",
    (_name, policy) => {
      expect(directives(policy).get("form-action")).toBe(
        "'self' https://accounts.google.com",
      );
    },
  );

  test.each(Object.entries(policies))(
    "never contains a wildcard or scheme-only source (%s)",
    (_name, policy) => {
      const sources = (directives(policy).get("form-action") ?? "").split(" ");
      for (const source of sources) {
        expect(source).not.toContain("*");
        expect(source).not.toMatch(/^[a-z][a-z0-9+.-]*:$/i);
        expect(source).toMatch(/^('self'|https:\/\/[a-z0-9.-]+)$/);
      }
    },
  );

  test("leaves every other production directive unchanged", () => {
    expect(policies.production).toBe(
      "default-src 'self'; " +
        "script-src 'self' 'nonce-testnonce123' 'strict-dynamic'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; " +
        "font-src 'self'; " +
        "connect-src 'self'; " +
        "frame-src 'none'; " +
        "object-src 'none'; " +
        "base-uri 'self'; " +
        "form-action 'self' https://accounts.google.com; " +
        "frame-ancestors 'none'; " +
        "upgrade-insecure-requests;",
    );
  });

  test("leaves every other development directive unchanged", () => {
    expect(policies.development).toBe(
      "default-src 'self'; " +
        "script-src 'self' 'nonce-testnonce123' 'strict-dynamic' 'unsafe-eval'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; " +
        "font-src 'self'; " +
        "connect-src 'self' ws://localhost:* ws://127.0.0.1:*; " +
        "frame-src 'none'; " +
        "object-src 'none'; " +
        "base-uri 'self'; " +
        "form-action 'self' https://accounts.google.com; " +
        "frame-ancestors 'none';",
    );
  });

  test("applies the same form-action to the static header policy", () => {
    for (const development of [false, true]) {
      const csp = getSecurityHeaders(development).find(
        ({ key }) => key === "Content-Security-Policy",
      )?.value;
      expect(directives(csp ?? "").get("form-action")).toBe(
        "'self' https://accounts.google.com",
      );
    }
  });
});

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
