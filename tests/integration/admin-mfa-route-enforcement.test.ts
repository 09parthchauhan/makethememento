import { globSync } from "node:fs";
import { join } from "node:path";

import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { env, isAdminMfaEnforced } from "@/lib/env";
import { generateToken, hashToken } from "@/server/auth/tokens";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import {
  adminAuditLog,
  adminUsers,
  customers,
  sessions,
} from "@/server/db/schema";

import { connectAsOwner, type TestTx } from "./db";
import { resetData } from "./fixtures";

vi.mock("server-only", () => ({}));
// The real env module with ADMIN_MFA_ENFORCED unset: guards.ts runs the real
// isAdminMfaEnforced() on the production default.
vi.mock("@/lib/env", async (importOriginal) => {
  const { loadRealEnvModule } = await import("../support/real-env");
  return loadRealEnvModule(importOriginal);
});
vi.mock("@/server/storage/service", () => ({
  createStorageService: () => ({
    productImageUrl: (bucket: string, key: string) =>
      `https://storage.invalid/${bucket}/${key}`,
  }),
}));
vi.mock("@/server/storage/product-image-store", () => ({
  createProductImageStore: () => {
    throw new Error("route enforcement tests never store images");
  },
}));
// Keeps the upload route off Upstash: a verified admin reaches the limiter and
// is answered 429, which proves the guard let the request through.
vi.mock("@/server/services/product-images/limit", () => ({
  checkAdminUploadLimit: async () => "limited",
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) ?? "" } : undefined,
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/server/db/client", () => ({
  withDbActor: vi.fn(
    <T>(actor: DbActor, fn: (tx: TestTx) => Promise<T>): Promise<T> =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role mm_app`);
        await tx.execute(actorSettingsQuery(actor));
        return fn(tx);
      }),
  ),
}));

// Generated from the file system, so a route added later is tested without
// editing this file. The MFA enrol/confirm/verify routes are excluded because
// they are how an unverified session becomes verified. The reset route is
// excluded for a different reason: it does require a verified session, but
// through requireVerifiedAdminIdentity() with its own MFA error contract,
// covered in src/server/auth/guards.test.ts and
// src/app/api/admin/mfa/routes.test.ts.
const API_DIR = join(process.cwd(), "src/app/api");
const MFA_ROUTES = [
  "admin/mfa/confirm/route.ts",
  "admin/mfa/enroll/route.ts",
  "admin/mfa/reset/route.ts",
  "admin/mfa/verify/route.ts",
];
const allAdminRoutes = globSync("admin/**/route.ts", { cwd: API_DIR })
  .map((file) => file.replaceAll("\\", "/"))
  .sort();
const enforcedRoutes = allAdminRoutes.filter(
  (file) => !MFA_ROUTES.includes(file),
);

// What a verified admin gets with an empty JSON body and unknown ids. Each
// status comes from a step after the guard and the origin check: 200 lists,
// 404 for an unknown product, 400 body validation, and 429 from the mocked
// upload limiter. A newly discovered route fails until it is added here.
const VERIFIED_ADMIN_OUTCOME: Record<
  string,
  { status: number; code?: string }
> = {
  "GET /api/admin/categories": { status: 200 },
  "PATCH /api/admin/categories/[id]": { status: 400, code: "invalid_input" },
  "GET /api/admin/products": { status: 200 },
  "POST /api/admin/products": { status: 400, code: "invalid_input" },
  "GET /api/admin/products/[id]": { status: 404, code: "not_found" },
  "PATCH /api/admin/products/[id]": { status: 400, code: "invalid_input" },
  "POST /api/admin/products/[id]/images": { status: 429, code: "rate_limited" },
  "POST /api/admin/products/[id]/sizes": { status: 400, code: "invalid_input" },
  "PATCH /api/admin/products/[id]/sizes/[sizeId]": {
    status: 400,
    code: "invalid_input",
  },
  "POST /api/admin/products/[id]/templates": {
    status: 400,
    code: "invalid_input",
  },
  "PATCH /api/admin/products/[id]/templates/[templateId]": {
    status: 400,
    code: "invalid_input",
  },
};

const METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD", "OPTIONS"];
type Handler = (request: Request, context: unknown) => Promise<Response>;

async function loadHandlers(file: string) {
  const mod = (await import(join(API_DIR, file))) as Record<string, unknown>;
  return METHODS.flatMap((method) => {
    const handler = mod[method];
    return typeof handler === "function"
      ? [{ method, handler: handler as Handler }]
      : [];
  });
}

const routeHandlers = await Promise.all(
  enforcedRoutes.map(async (file) => ({
    file,
    handlers: await loadHandlers(file),
  })),
);
const cases = routeHandlers.flatMap(({ file, handlers }) =>
  handlers.map(({ method, handler }) => ({
    name: `${method} /api/${file.replace(/\/route\.ts$/, "")}`,
    file,
    method,
    handler,
  })),
);

function callRoute(file: string, method: string, handler: Handler) {
  const path = `/api/${file.replace(/\/route\.ts$/, "")}`;
  const params = Object.fromEntries(
    [...path.matchAll(/\[([^\]]+)\]/g)].map((match) => [
      match[1] ?? "",
      "00000000-0000-4000-8000-00000000f00d",
    ]),
  );
  const url = `https://store.invalid${path.replace(
    /\[[^\]]+\]/g,
    "00000000-0000-4000-8000-00000000f00d",
  )}`;
  const hasBody = method !== "GET" && method !== "HEAD";
  const request = new Request(url, {
    method,
    headers: {
      origin: "https://store.invalid",
      ...(hasBody ? { "content-type": "application/json" } : {}),
    },
    body: hasBody ? "{}" : undefined,
  });
  return handler(request, { params: Promise.resolve(params) });
}

const SESSION_COOKIE = "__Secure-next-auth.session-token";
const jar = new Map<string, string>();
const { db, close } = connectAsOwner();
afterAll(close);

/**
 * A session as a Google sign-in creates it: after the role was granted, so
 * every guard check passes except MFA verification when `verified` is false.
 */
async function googleSignIn(options: {
  role: "admin" | "staff";
  enrolled: boolean;
  verified: boolean;
}): Promise<void> {
  const email = `${options.role}-mfa@example.test`;
  const [customer] = await db
    .insert(customers)
    .values({ email, emailVerified: sql`now() - interval '1 hour'` })
    .returning({ id: customers.id });
  await db.insert(adminUsers).values({
    email,
    role: options.role,
    customerId: customer?.id ?? null,
    twoFactorEnabledAt: options.enrolled
      ? sql`now() - interval '1 hour'`
      : null,
    createdAt: sql`now() - interval '1 hour'`,
    updatedAt: sql`now() - interval '1 hour'`,
  });
  const token = generateToken();
  await db.insert(sessions).values({
    sessionTokenHash: hashToken(token),
    userId: customer?.id ?? "",
    createdAt: sql`now() - interval '1 minute'`,
    expires: sql`now() + interval '1 hour'`,
    twoFactorVerifiedAt: options.verified ? sql`now()` : null,
  });
  jar.set(SESSION_COOKIE, token);
}

beforeEach(async () => {
  jar.clear();
  await resetData(db);
});

describe("MFA enforcement on every /api/admin handler", () => {
  test("runs the real env module with the production MFA default", () => {
    expect(env.ADMIN_MFA_ENFORCED).toBeUndefined();
    expect(isAdminMfaEnforced(env.ADMIN_MFA_ENFORCED)).toBe(true);
  });

  test("every verified-admin expectation matches a discovered handler", () => {
    expect(Object.keys(VERIFIED_ADMIN_OUTCOME).sort()).toEqual(
      cases.map(({ name }) => name).sort(),
    );
  });

  test("the inventory finds the MFA routes and the guarded routes (not vacuous)", () => {
    expect(allAdminRoutes.filter((file) => MFA_ROUTES.includes(file))).toEqual(
      MFA_ROUTES,
    );
    expect(enforcedRoutes.length).toBeGreaterThanOrEqual(9);
    for (const { file, handlers } of routeHandlers) {
      expect(handlers.length, `${file} exports no handler`).toBeGreaterThan(0);
    }
  });

  describe.each(cases)("$name", ({ file, method, handler }) => {
    test.each([
      { label: "enrolled admin", role: "admin", enrolled: true },
      { label: "admin not enrolled", role: "admin", enrolled: false },
      { label: "enrolled staff", role: "staff", enrolled: true },
    ] as const)(
      "answers 403 mfa_required to an unverified $label and writes nothing",
      async ({ role, enrolled }) => {
        await googleSignIn({ role, enrolled, verified: false });
        const response = await callRoute(file, method, handler);
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({
          error: { code: "mfa_required" },
        });
        expect(await db.select().from(adminAuditLog)).toHaveLength(0);
      },
    );

    test("lets a verified admin session past the guard", async () => {
      const name = `${method} /api/${file.replace(/\/route\.ts$/, "")}`;
      const expected = VERIFIED_ADMIN_OUTCOME[name];
      expect(expected, `add ${name} to VERIFIED_ADMIN_OUTCOME`).toBeDefined();
      await googleSignIn({ role: "admin", enrolled: true, verified: true });
      const response = await callRoute(file, method, handler);
      expect(response.status).toBe(expected?.status);
      if (expected?.code) {
        expect(await response.json()).toMatchObject({
          error: { code: expected.code },
        });
      }
    });
  });
});
