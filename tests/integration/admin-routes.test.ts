import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { generateToken, hashToken } from "@/server/auth/tokens";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import {
  adminAuditLog,
  adminUsers,
  categories,
  customers,
  products,
  sessions,
} from "@/server/db/schema";

import { connectAsOwner, type TestTx } from "./db";
import { FIXED_CATEGORIES, resetData } from "./fixtures";

vi.mock("server-only", () => ({}));
// The real env module, so the "by default" cases below exercise the
// production configuration rather than a copy of it.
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
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) ?? "" } : undefined,
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
  }),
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

// Real guards, real sessions, real services and the real database: only the
// cookie jar and the connection are test doubles.
const productsRoute = await import("@/app/api/admin/products/route");
const categoryRoute = await import("@/app/api/admin/categories/[id]/route");
const categoriesRoute = await import("@/app/api/admin/categories/route");

const SESSION_COOKIE = "__Secure-next-auth.session-token";
const jar = new Map<string, string>();
const { db, close } = connectAsOwner();
afterAll(close);

const canvas = FIXED_CATEGORIES[0];

/** Sessions start without MFA verification; a test must opt in explicitly. */
async function signIn(
  role: "admin" | "staff",
  { mfaVerified = false }: { mfaVerified?: boolean } = {},
): Promise<void> {
  const [customer] = await db
    .insert(customers)
    .values({ email: `${role}@example.test` })
    .returning({ id: customers.id });
  await db.insert(adminUsers).values({
    email: `${role}@example.test`,
    role,
    customerId: customer?.id ?? null,
    twoFactorEnabledAt: sql`now() - interval '1 hour'`,
    createdAt: sql`now() - interval '1 hour'`,
    updatedAt: sql`now() - interval '1 hour'`,
  });
  const token = generateToken();
  await db.insert(sessions).values({
    sessionTokenHash: hashToken(token),
    userId: customer?.id ?? "",
    createdAt: sql`now() - interval '1 minute'`,
    expires: sql`now() + interval '1 hour'`,
    twoFactorVerifiedAt: mfaVerified ? sql`now()` : null,
  });
  jar.set(SESSION_COOKIE, token);
}

const write = (method: string, url: string, body: unknown) =>
  new Request(url, {
    method,
    headers: {
      "content-type": "application/json",
      origin: "https://store.invalid",
    },
    body: JSON.stringify(body),
  });

const newProduct = {
  categoryId: canvas.id,
  slug: "staff-attempt",
  name: "Staff attempt",
  description: "",
  productType: "canvas",
};

beforeEach(async () => {
  jar.clear();
  await resetData(db);
});

describe("admin writes with a real staff session", () => {
  test("POST /api/admin/products is 403 and creates no row and no audit row", async () => {
    await signIn("staff", { mfaVerified: true });
    const response = await productsRoute.POST(
      write("POST", "https://store.invalid/api/admin/products", newProduct),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "forbidden" },
    });
    expect(await db.select().from(products)).toHaveLength(0);
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
  });

  test("PATCH /api/admin/categories/[id] is 403 and changes nothing; POST categories does not exist", async () => {
    await signIn("staff", { mfaVerified: true });
    const [before] = await db
      .select()
      .from(categories)
      .where(eq(categories.id, canvas.id));
    const response = await categoryRoute.PATCH(
      write(
        "PATCH",
        `https://store.invalid/api/admin/categories/${canvas.id}`,
        {
          name: "Hijacked",
          expectedUpdatedAt: before?.updatedAt.toISOString(),
        },
      ),
      { params: Promise.resolve({ id: canvas.id }) },
    );
    expect(response.status).toBe(403);
    const [after] = await db
      .select()
      .from(categories)
      .where(eq(categories.id, canvas.id));
    expect(after).toEqual(before);
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
    expect(Object.keys(categoriesRoute)).toEqual(["GET"]);
  });

  test("the same POST succeeds for a real admin session (the 403 is the role, not the setup)", async () => {
    await signIn("admin", { mfaVerified: true });
    const response = await productsRoute.POST(
      write("POST", "https://store.invalid/api/admin/products", newProduct),
    );
    expect(response.status).toBe(201);
    expect(await db.select().from(adminAuditLog)).toHaveLength(1);
  });
});

describe("admin writes with a real session that has not passed MFA", () => {
  test("POST /api/admin/products is 403 mfa_required for an admin by default", async () => {
    await signIn("admin");
    const response = await productsRoute.POST(
      write("POST", "https://store.invalid/api/admin/products", newProduct),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "mfa_required" },
    });
    expect(await db.select().from(products)).toHaveLength(0);
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
  });
});
