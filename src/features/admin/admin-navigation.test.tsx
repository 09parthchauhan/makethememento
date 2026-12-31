import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { AdminAccessState, AdminMfaNotice } from "./admin-feedback";
import { AdminNavigationContent } from "./admin-navigation";

function activeLinks(markup: string): string[] {
  return [...markup.matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g)].map(
    (match) => match[0],
  );
}

describe("AdminNavigationContent", () => {
  test("highlights active admin section accurately", () => {
    const overview = renderToStaticMarkup(
      <AdminNavigationContent pathname="/admin" />,
    );
    expect(overview).toContain('aria-label="Admin navigation"');
    expect(activeLinks(overview)).toHaveLength(1);
    expect(activeLinks(overview)[0]).toContain('href="/admin"');

    const categories = renderToStaticMarkup(
      <AdminNavigationContent pathname="/admin/categories" />,
    );
    expect(activeLinks(categories)).toHaveLength(1);
    expect(activeLinks(categories)[0]).toContain('href="/admin/categories"');

    const productDetail = renderToStaticMarkup(
      <AdminNavigationContent pathname="/admin/products/00000000-0000-4000-8000-000000000001" />,
    );
    expect(activeLinks(productDetail)).toHaveLength(1);
    expect(activeLinks(productDetail)[0]).toContain('href="/admin/products"');
  });
});

describe("AdminAccessState and AdminMfaNotice", () => {
  test("renders honest states for mock mode, 401, 403, and error", () => {
    const mock = renderToStaticMarkup(<AdminAccessState kind="unavailable" />);
    expect(mock).toContain("unavailable in development mock mode");
    expect(mock).not.toContain("/api/auth/signin");

    const unauth = renderToStaticMarkup(
      <AdminAccessState kind="unauthenticated" />,
    );
    expect(unauth).toContain("Sign in to access the catalogue admin");
    expect(unauth).toContain('href="/api/auth/signin?callbackUrl=%2Fadmin"');

    const forbidden = renderToStaticMarkup(
      <AdminAccessState kind="forbidden" />,
    );
    expect(forbidden).toContain('role="alert"');
    expect(forbidden).toContain("do not have access");

    const error = renderToStaticMarkup(<AdminAccessState kind="error" />);
    expect(error).toContain('role="alert"');
    expect(error).toContain("could not be verified");
  });

  test("warns when two-factor enforcement is disabled for rollout", () => {
    const notice = renderToStaticMarkup(<AdminMfaNotice />);
    expect(notice).toContain(
      "Two-factor authentication enforcement is currently disabled",
    );
    expect(notice).toContain('href="/admin/mfa"');
  });
});
