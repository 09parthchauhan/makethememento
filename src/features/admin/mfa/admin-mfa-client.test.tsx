import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { AdminMfaClient } from "./admin-mfa-client";

describe("AdminMfaClient", () => {
  test("renders enrollment setup button when not enrolled", () => {
    const html = renderToStaticMarkup(
      <AdminMfaClient
        role="admin"
        initialEnrolled={false}
        initialVerified={false}
      />,
    );
    expect(html).toContain("Set up your authenticator app");
    expect(html).toContain("Start MFA setup");
    expect(html).not.toContain("Reset MFA");
  });

  test("renders accessible verification form with recovery toggle when enrolled", () => {
    const html = renderToStaticMarkup(
      <AdminMfaClient
        role="staff"
        initialEnrolled={true}
        initialVerified={false}
      />,
    );
    expect(html).toContain('for="mfa-verify-code"');
    expect(html).toContain('autoComplete="one-time-code"');
    expect(html).toContain("Use a recovery code instead");
  });

  test("shows reset form only for verified admins, never staff", () => {
    const adminHtml = renderToStaticMarkup(
      <AdminMfaClient
        role="admin"
        initialEnrolled={true}
        initialVerified={true}
      />,
    );
    expect(adminHtml).toContain("MFA verified for this session");
    expect(adminHtml).toContain("Reset MFA");

    const staffHtml = renderToStaticMarkup(
      <AdminMfaClient
        role="staff"
        initialEnrolled={true}
        initialVerified={true}
      />,
    );
    expect(staffHtml).toContain("MFA verified for this session");
    expect(staffHtml).not.toContain("Reset MFA");
  });
});
