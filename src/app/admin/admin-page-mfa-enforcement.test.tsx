import { globSync } from "node:fs";
import { join } from "node:path";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import type * as SessionStoreModule from "@/server/auth/session-store";
import type { SessionContext } from "@/server/auth/session-store";
import { generateToken } from "@/server/auth/tokens";

// The real resolveAdminAccess(), the real guards and the real env module run
// here. Only the cookie jar, the database client
// and the session row lookup are test doubles, so removing MFA enforcement from
// guards.ts makes these pages render instead of redirecting.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", async (importOriginal) => {
  const { loadRealEnvModule } = await import("../../../tests/support/real-env");
  return loadRealEnvModule(importOriginal);
});

const SESSION_COOKIE = "__Secure-next-auth.session-token";
const sessionToken = generateToken();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === SESSION_COOKIE ? { name, value: sessionToken } : undefined,
    getAll: () => [{ name: SESSION_COOKIE, value: sessionToken }],
  }),
}));
vi.mock("@/server/db/client", () => ({
  withDbActor: (_actor: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    fn({}),
}));

const mockLoadSessionContext = vi.fn<() => Promise<SessionContext | null>>();
vi.mock("@/server/auth/session-store", async (importOriginal) => {
  const actual = await importOriginal<typeof SessionStoreModule>();
  return { ...actual, loadSessionContext: () => mockLoadSessionContext() };
});

const mockRedirect = vi.fn((target: string) => {
  throw new Error(`NEXT_REDIRECT:${target}`);
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  redirect: (target: string) => mockRedirect(target),
}));

const root = process.cwd();
const PRE_MFA_PAGE = "mfa/page.tsx";
const allPages = globSync("**/page.tsx", { cwd: join(root, "src/app/admin") })
  .map((file) => file.replaceAll("\\", "/"))
  .sort();
const guardedPages = allPages.filter((file) => file !== PRE_MFA_PAGE);

type PageModule = { default: (props: unknown) => Promise<unknown> };

const pageModules = new Map<string, PageModule>();

async function renderPage(file: string): Promise<unknown> {
  const mod = pageModules.get(file);
  if (!mod) throw new Error(`page module not preloaded: ${file}`);
  const params = Object.fromEntries(
    [...file.matchAll(/\[([^\]]+)\]/g)].map((match) => [
      match[1] ?? "",
      "00000000-0000-4000-8000-000000000002",
    ]),
  );
  return mod.default({
    params: Promise.resolve(params),
    searchParams: Promise.resolve({}),
  });
}

const HOUR = 60 * 60 * 1000;

/** A Google sign-in after the role grant: fresh session, newer than admin.updatedAt. */
function googleSession(options: {
  role: "admin" | "staff";
  enrolled: boolean;
  verifiedAt: (now: Date, sessionCreatedAt: Date) => Date | null;
}): SessionContext {
  const now = new Date("2026-06-01T12:00:00.000Z");
  const createdAt = new Date(now.getTime() - 60_000);
  return {
    customer: {
      id: "00000000-0000-4000-8000-0000000000c1",
      email: "admin@example.test",
      name: null,
      emailVerified: null,
    },
    session: {
      expires: new Date(now.getTime() + HOUR),
      createdAt,
      twoFactorVerifiedAt: options.verifiedAt(now, createdAt),
    },
    admin: {
      id: "00000000-0000-4000-8000-0000000000a1",
      role: options.role,
      updatedAt: new Date(now.getTime() - HOUR),
      twoFactorEnabledAt: options.enrolled
        ? new Date(now.getTime() - HOUR)
        : null,
    },
    now,
  };
}

const unverifiedSessions = [
  {
    label: "enrolled admin, never verified",
    context: googleSession({
      role: "admin",
      enrolled: true,
      verifiedAt: () => null,
    }),
  },
  {
    label: "admin not enrolled yet",
    context: googleSession({
      role: "admin",
      enrolled: false,
      verifiedAt: () => null,
    }),
  },
  {
    label: "enrolled staff, never verified",
    context: googleSession({
      role: "staff",
      enrolled: true,
      verifiedAt: () => null,
    }),
  },
  {
    label: "verification older than the session",
    context: googleSession({
      role: "admin",
      enrolled: true,
      verifiedAt: (_now, createdAt) => new Date(createdAt.getTime() - 1000),
    }),
  },
];

type LayoutComponent = (props: { children: ReactNode }) => Promise<ReactNode>;

// Layouts and pages are imported once up front: their module graphs are heavy
// and paying that cost inside each timed test made the suite flaky under load.
let verifiedLayout: LayoutComponent;
let rootLayout: LayoutComponent;

beforeAll(async () => {
  for (const file of allPages) {
    pageModules.set(
      file,
      (await import(join(root, "src/app/admin", file))) as PageModule,
    );
  }
  [verifiedLayout, rootLayout] = await Promise.all([
    import("./(verified)/layout").then((m) => m.default),
    import("./layout").then((m) => m.default),
  ]);
});

beforeEach(() => {
  mockLoadSessionContext.mockReset();
  mockRedirect.mockClear();
});

describe("admin pages enforce MFA through the real guard", () => {
  test("discovers every admin page (the scan is not vacuous)", () => {
    expect(allPages).toContain(PRE_MFA_PAGE);
    expect(guardedPages).toEqual(
      expect.arrayContaining([
        "(verified)/page.tsx",
        "(verified)/categories/page.tsx",
        "(verified)/products/page.tsx",
        "(verified)/products/new/page.tsx",
        "(verified)/products/[id]/page.tsx",
      ]),
    );
  });

  describe.each(guardedPages)("src/app/admin/%s", (file) => {
    test.each(unverifiedSessions)(
      "redirects to /admin/mfa: $label",
      async ({ context }) => {
        mockLoadSessionContext.mockResolvedValue(context);
        await expect(renderPage(file)).rejects.toThrow(
          "NEXT_REDIRECT:/admin/mfa",
        );
        expect(mockLoadSessionContext).toHaveBeenCalledTimes(1);
        expect(mockRedirect).toHaveBeenCalledWith("/admin/mfa");
      },
    );

    test("renders without a redirect for a freshly verified session", async () => {
      mockLoadSessionContext.mockResolvedValue(
        googleSession({
          role: "admin",
          enrolled: true,
          verifiedAt: (now) => new Date(now.getTime() - 1000),
        }),
      );
      await expect(renderPage(file)).resolves.toBeTruthy();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });

  // Defence in depth: the layout wrapping every admin page except /admin/mfa
  // redirects on its own, so a page added without its own guard still cannot
  // render admin content to an unverified session.
  test.each(unverifiedSessions)(
    "the verified-only admin layout redirects to /admin/mfa: $label",
    async ({ context }) => {
      mockLoadSessionContext.mockResolvedValue(context);
      await expect(
        verifiedLayout({ children: <div>PROTECTED_ADMIN_CHILD</div> }),
      ).rejects.toThrow("NEXT_REDIRECT:/admin/mfa");
      expect(mockLoadSessionContext).toHaveBeenCalledTimes(1);
      expect(mockRedirect).toHaveBeenCalledWith("/admin/mfa");
    },
  );

  test("the root admin layout still renders /admin/mfa for an unverified session, without navigation", async () => {
    mockLoadSessionContext.mockResolvedValue(
      googleSession({ role: "admin", enrolled: true, verifiedAt: () => null }),
    );
    const element = await rootLayout({
      children: <div>MFA_PAGE_CONTENT</div>,
    });
    const markup = renderToStaticMarkup(element);
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(markup).toContain("MFA_PAGE_CONTENT");
    expect(markup).not.toContain('aria-label="Admin navigation"');
  });
  test("the MFA page itself stays reachable for an unverified session", async () => {
    mockLoadSessionContext.mockResolvedValue(
      googleSession({ role: "admin", enrolled: true, verifiedAt: () => null }),
    );
    await expect(renderPage(PRE_MFA_PAGE)).resolves.toBeTruthy();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
