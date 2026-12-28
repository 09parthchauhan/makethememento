import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { AdminAccessState } from "./admin-feedback";
import { buildAdminSignInHref, safeAdminReturnPath } from "./admin-return-path";

describe("safeAdminReturnPath", () => {
  test("allows relative paths under /admin including subroutes and query strings", () => {
    expect(safeAdminReturnPath("/admin")).toBe("/admin");
    expect(safeAdminReturnPath("/admin/categories")).toBe("/admin/categories");
    expect(safeAdminReturnPath("/admin/products")).toBe("/admin/products");
    expect(safeAdminReturnPath("/admin/products/123?tab=sizes")).toBe(
      "/admin/products/123?tab=sizes",
    );
  });

  test("rejects external, protocol-relative, non-admin, and malformed destinations", () => {
    expect(safeAdminReturnPath("https://evil.example/admin")).toBe("/admin");
    expect(safeAdminReturnPath("http://evil.example/admin")).toBe("/admin");
    expect(safeAdminReturnPath("//evil.example/admin")).toBe("/admin");
    expect(safeAdminReturnPath("/\\evil.example")).toBe("/admin");
    expect(safeAdminReturnPath("/account/orders")).toBe("/admin");
    expect(safeAdminReturnPath("/admin-evil")).toBe("/admin");
    expect(safeAdminReturnPath("/admin/../account")).toBe("/admin");
    expect(safeAdminReturnPath("javascript:alert(1)")).toBe("/admin");
    expect(safeAdminReturnPath("")).toBe("/admin");
    expect(safeAdminReturnPath("   ")).toBe("/admin");
    expect(safeAdminReturnPath(undefined)).toBe("/admin");
    expect(safeAdminReturnPath(null)).toBe("/admin");
    expect(safeAdminReturnPath("/admin/\nfoo")).toBe("/admin");
  });

  test("builds encoded sign-in href with safe callbackUrl", () => {
    expect(buildAdminSignInHref("/admin/categories")).toBe(
      "/api/auth/signin?callbackUrl=%2Fadmin%2Fcategories",
    );
    expect(buildAdminSignInHref("//evil.example")).toBe(
      "/api/auth/signin?callbackUrl=%2Fadmin",
    );
  });

  test("AdminAccessState renders validated callbackUrl on unauthenticated sign-in link", () => {
    const valid = renderToStaticMarkup(
      <AdminAccessState kind="unauthenticated" returnTo="/admin/products" />,
    );
    expect(valid).toContain(
      'href="/api/auth/signin?callbackUrl=%2Fadmin%2Fproducts"',
    );

    const blocked = renderToStaticMarkup(
      <AdminAccessState kind="unauthenticated" returnTo="//evil.example" />,
    );
    expect(blocked).toContain('href="/api/auth/signin?callbackUrl=%2Fadmin"');
  });
});
