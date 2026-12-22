import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError } from "@/server/auth/errors";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import {
  adminAuditLog,
  adminUsers,
  categories,
  products,
} from "@/server/db/schema";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";
import type * as AuditModule from "@/server/services/audit";

import { connectAsOwner, type TestTx } from "./db";
import { FIXED_CATEGORIES, resetData } from "./fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
// The real withDbActor, but on the test database and as mm_app, so the
// service runs against row-level security and column grants as in production.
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
vi.mock("@/server/services/audit", async (importOriginal) => {
  const actual = await importOriginal<typeof AuditModule>();
  return { ...actual, writeAudit: vi.fn(actual.writeAudit) };
});

const { listAdminCategories, updateAdminCategory } =
  await import("@/server/services/admin-catalog/categories");
const { writeAudit } = await import("@/server/services/audit");

const { db, close } = connectAsOwner();
afterAll(close);

const canvas = FIXED_CATEGORIES[0];
let admin: Parameters<typeof updateAdminCategory>[0];
let staff: Parameters<typeof updateAdminCategory>[0];

beforeEach(async () => {
  await resetData(db);
  const rows = await db
    .insert(adminUsers)
    .values([
      { email: "admin@example.test", role: "admin" },
      { email: "staff@example.test", role: "staff" },
    ])
    .returning({ id: adminUsers.id, role: adminUsers.role });
  const adminId = rows.find((r) => r.role === "admin")?.id ?? "";
  const staffId = rows.find((r) => r.role === "staff")?.id ?? "";
  admin = {
    role: "admin",
    adminUserId: adminId,
    actor: { kind: "admin", adminUserId: adminId },
  };
  staff = {
    role: "staff",
    adminUserId: staffId,
    actor: { kind: "staff", adminUserId: staffId },
  };
});

async function current(id: string) {
  const [row] = await db.select().from(categories).where(eq(categories.id, id));
  if (!row) throw new Error("category missing");
  return row;
}
const audits = () => db.select().from(adminAuditLog);
const iso = (date: Date) => date.toISOString();

async function expectCode(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AdminCatalogError);
  expect(error).toMatchObject({ code });
}

describe("listAdminCategories", () => {
  test("includes archived categories, in sort order, with the contract fields", async () => {
    await db.insert(categories).values({
      slug: "retired",
      name: "Retired",
      sortOrder: 9,
      active: false,
    });
    const list = await listAdminCategories(admin);
    expect(list.map((c) => c.slug)).toEqual([
      "canvas-wall-art",
      "posters-framed-prints",
      "home-lifestyle",
      "personalized-gifts",
      "retired",
    ]);
    expect(list.at(-1)).toMatchObject({ active: false, sortOrder: 9 });
    expect(Object.keys(list[0] ?? {}).sort()).toEqual(
      [
        "active",
        "createdAt",
        "description",
        "id",
        "name",
        "slug",
        "sortOrder",
        "updatedAt",
      ].sort(),
    );
  });

  test("staff can list too", async () => {
    expect(await listAdminCategories(staff)).toHaveLength(4);
  });

  test("any other role is refused at the service boundary", async () => {
    const customer = { ...staff, role: "customer" } as unknown as typeof staff;
    await expect(listAdminCategories(customer)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("updateAdminCategory", () => {
  test("edits fields, bumps updatedAt and writes one category.update audit row", async () => {
    const before = await current(canvas.id);
    const result = await updateAdminCategory(
      admin,
      canvas.id,
      { name: "Wall art", description: "Line one\nLine two", sortOrder: 7 },
      iso(before.updatedAt),
    );
    expect(result).toMatchObject({
      id: canvas.id,
      slug: "canvas-wall-art",
      name: "Wall art",
      description: "Line one\nLine two",
      sortOrder: 7,
      active: true,
    });
    const after = await current(canvas.id);
    expect(after.updatedAt.getTime()).toBeGreaterThan(
      before.updatedAt.getTime(),
    );
    expect(result.updatedAt).toBe(iso(after.updatedAt));
    expect(after.slug).toBe("canvas-wall-art");

    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      adminUserId: admin.adminUserId,
      actorRole: "admin",
      action: "category.update",
      entityType: "category",
      entityId: canvas.id,
      changes: {
        name: { from: "Canvas & Wall Art", to: "Wall art" },
        description: { from: "", to: "Line one\nLine two" },
        sortOrder: { from: 1, to: 7 },
      },
    });
  });

  test("archiving keeps the row with active=false and writes category.archive", async () => {
    const before = await current(canvas.id);
    const result = await updateAdminCategory(
      admin,
      canvas.id,
      { active: false },
      iso(before.updatedAt),
    );
    expect(result.active).toBe(false);
    expect((await current(canvas.id)).active).toBe(false);
    expect(await db.select().from(categories)).toHaveLength(4);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "category.archive",
      changes: { active: { from: true, to: false } },
    });
  });

  test("restoring writes category.restore", async () => {
    await db
      .update(categories)
      .set({ active: false })
      .where(eq(categories.id, canvas.id));
    const before = await current(canvas.id);
    await updateAdminCategory(
      admin,
      canvas.id,
      { active: true },
      iso(before.updatedAt),
    );
    expect((await audits())[0]).toMatchObject({ action: "category.restore" });
  });

  test("archiving a category with an active product is a rule_violation and changes nothing", async () => {
    await db.insert(products).values({
      categoryId: canvas.id,
      slug: "live-product",
      name: "Live",
      description: "",
      productType: "canvas",
    });
    const before = await current(canvas.id);
    await expectCode(
      updateAdminCategory(
        admin,
        canvas.id,
        { active: false },
        iso(before.updatedAt),
      ),
      "rule_violation",
    );
    expect(await current(canvas.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("archiving is allowed when the category's products are all archived", async () => {
    await db.insert(products).values({
      categoryId: canvas.id,
      slug: "old-product",
      name: "Old",
      description: "",
      productType: "canvas",
      active: false,
    });
    const before = await current(canvas.id);
    const result = await updateAdminCategory(
      admin,
      canvas.id,
      { active: false },
      iso(before.updatedAt),
    );
    expect(result.active).toBe(false);
  });

  test("a duplicate name is name_taken and changes nothing", async () => {
    const before = await current(canvas.id);
    await expectCode(
      updateAdminCategory(
        admin,
        canvas.id,
        { name: "Home & Lifestyle" },
        iso(before.updatedAt),
      ),
      "name_taken",
    );
    expect(await current(canvas.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a stale write is stale_write, changes nothing and writes no audit row", async () => {
    const before = await current(canvas.id);
    await expectCode(
      updateAdminCategory(
        admin,
        canvas.id,
        { name: "Stale" },
        iso(new Date(before.updatedAt.getTime() - 1000)),
      ),
      "stale_write",
    );
    expect(await current(canvas.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a no-op PATCH returns the current record, keeps updatedAt and writes no audit row", async () => {
    const before = await current(canvas.id);
    const result = await updateAdminCategory(
      admin,
      canvas.id,
      { name: before.name, sortOrder: before.sortOrder, active: true },
      iso(before.updatedAt),
    );
    expect(result.updatedAt).toBe(iso(before.updatedAt));
    expect(await current(canvas.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a stale no-op is still stale_write", async () => {
    const before = await current(canvas.id);
    await expectCode(
      updateAdminCategory(
        admin,
        canvas.id,
        { name: before.name },
        iso(new Date(before.updatedAt.getTime() - 1000)),
      ),
      "stale_write",
    );
  });

  test("an unknown id is not_found", async () => {
    await expectCode(
      updateAdminCategory(
        admin,
        "00000000-0000-4000-8000-000000000999",
        { name: "x" },
        "2026-01-01T00:00:00.000Z",
      ),
      "not_found",
    );
  });

  test("staff are refused before anything is read or written", async () => {
    const before = await current(canvas.id);
    await expect(
      updateAdminCategory(
        staff,
        canvas.id,
        { name: "Nope" },
        iso(before.updatedAt),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await current(canvas.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a failing audit write rolls the category change back", async () => {
    vi.mocked(writeAudit).mockRejectedValueOnce(new Error("audit failed"));
    const before = await current(canvas.id);
    await expect(
      updateAdminCategory(
        admin,
        canvas.id,
        { name: "Rolled back" },
        iso(before.updatedAt),
      ),
    ).rejects.toThrow("audit failed");
    expect(await current(canvas.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });
});

describe("updatedAt and optimistic concurrency", () => {
  test("a same-millisecond double update still gives distinct updatedAt, and the second stale write fails", async () => {
    // A row whose updated_at is ahead of the clock: the clock alone would
    // give a value that is not later, so the +1 ms rule must apply.
    await db.execute(
      sql`update categories set updated_at = date_trunc('milliseconds', clock_timestamp()) + interval '1 day' where id = ${canvas.id}`,
    );
    const first = await current(canvas.id);
    const one = await updateAdminCategory(
      admin,
      canvas.id,
      { name: "One" },
      iso(first.updatedAt),
    );
    expect(Date.parse(one.updatedAt)).toBe(first.updatedAt.getTime() + 1);

    // A second writer still holding the first value is stale, even though the
    // two timestamps are one millisecond apart.
    await expectCode(
      updateAdminCategory(
        admin,
        canvas.id,
        { name: "Two" },
        iso(first.updatedAt),
      ),
      "stale_write",
    );
    expect((await current(canvas.id)).name).toBe("One");

    const two = await updateAdminCategory(
      admin,
      canvas.id,
      { name: "Two" },
      one.updatedAt,
    );
    expect(Date.parse(two.updatedAt)).toBe(Date.parse(one.updatedAt) + 1);
  });

  test("rapid back-to-back updates never repeat an updatedAt", async () => {
    let expected = iso((await current(canvas.id)).updatedAt);
    const seen = new Set<string>([expected]);
    for (let i = 1; i <= 8; i += 1) {
      const result = await updateAdminCategory(
        admin,
        canvas.id,
        { sortOrder: 100 + i },
        expected,
      );
      expect(seen.has(result.updatedAt)).toBe(false);
      seen.add(result.updatedAt);
      expected = result.updatedAt;
    }
    expect(seen.size).toBe(9);
  });

  test("two concurrent updates from the same version: exactly one wins", async () => {
    const before = await current(canvas.id);
    const results = await Promise.allSettled([
      updateAdminCategory(
        admin,
        canvas.id,
        { name: "A" },
        iso(before.updatedAt),
      ),
      updateAdminCategory(
        admin,
        canvas.id,
        { name: "B" },
        iso(before.updatedAt),
      ),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.reason).toMatchObject({ code: "stale_write" });
    expect(await audits()).toHaveLength(1);
  });
});
