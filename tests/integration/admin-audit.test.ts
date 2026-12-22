import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import { adminAuditLog, adminUsers, categories } from "@/server/db/schema";

import { connectAsOwner, type TestTx } from "./db";
import { resetData } from "./fixtures";

vi.mock("server-only", () => ({}));

const { auditChanges, createAuditChanges, writeAudit } =
  await import("@/server/services/audit");

const { db, close } = connectAsOwner();
afterAll(close);

let adminUserId = "";
let staffUserId = "";
beforeEach(async () => {
  await resetData(db);
  const rows = await db
    .insert(adminUsers)
    .values([
      { email: "admin@example.test", role: "admin" },
      { email: "staff@example.test", role: "staff" },
    ])
    .returning({ id: adminUsers.id, role: adminUsers.role });
  adminUserId = rows.find((r) => r.role === "admin")?.id ?? "";
  staffUserId = rows.find((r) => r.role === "staff")?.id ?? "";
});

/** One transaction as mm_app with the real actor settings; it commits or rolls back for real. */
function asActor<T>(actor: DbActor, fn: (tx: TestTx) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role mm_app`);
    await tx.execute(actorSettingsQuery(actor));
    return fn(tx);
  });
}

const admin = () => ({ kind: "admin", adminUserId }) satisfies DbActor;

async function createCategory(tx: TestTx, slug: string) {
  const [row] = await tx
    .insert(categories)
    .values({ slug, name: `Name ${slug}` })
    .returning({ id: categories.id });
  if (!row) throw new Error("no row");
  return row.id;
}

describe("audit writes are atomic with the change", () => {
  test("a create writes the row and its audit row, owned by the admin", async () => {
    const id = await asActor(admin(), async (tx) => {
      const categoryId = await createCategory(tx, "extra");
      await writeAudit(
        tx,
        { adminUserId, role: "admin" },
        {
          action: "category.create",
          entity: "category",
          entityId: categoryId,
          changes: createAuditChanges({ slug: "extra" }),
        },
      );
      return categoryId;
    });
    const rows = await db.select().from(adminAuditLog);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      adminUserId,
      actorRole: "admin",
      action: "category.create",
      entityType: "category",
      entityId: id,
      changes: { after: { slug: "extra" } },
    });
    expect(
      await db.select().from(categories).where(eq(categories.id, id)),
    ).toHaveLength(1);
  });

  test("a failing audit insert rolls the change back", async () => {
    await expect(
      asActor(admin(), async (tx) => {
        const categoryId = await createCategory(tx, "doomed");
        // A malformed audit entry throws after the category insert succeeded.
        await writeAudit(
          tx,
          { adminUserId: "not-a-uuid", role: "admin" },
          {
            action: "category.update",
            entity: "category",
            entityId: categoryId,
            changes: { name: { from: "a", to: "b" } },
          },
        );
      }),
    ).rejects.toThrow();
    expect(
      await db.select().from(categories).where(eq(categories.slug, "doomed")),
    ).toHaveLength(0);
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
  });

  test("a database refusal of the audit row (a different admin id) rolls the change back", async () => {
    await expect(
      asActor(admin(), async (tx) => {
        const categoryId = await createCategory(tx, "doomed-two");
        await writeAudit(
          tx,
          // The row policy requires the actor's own id.
          { adminUserId: staffUserId, role: "admin" },
          {
            action: "category.create",
            entity: "category",
            entityId: categoryId,
            changes: { after: { a: 1 } },
          },
        );
      }),
    ).rejects.toThrow();
    expect(
      await db
        .select()
        .from(categories)
        .where(eq(categories.slug, "doomed-two")),
    ).toHaveLength(0);
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
  });

  test("no changes writes no audit row", async () => {
    await asActor(admin(), (tx) =>
      writeAudit(
        tx,
        { adminUserId, role: "admin" },
        {
          action: "category.update",
          entity: "category",
          entityId: null,
          changes: auditChanges({ name: "x" }, { name: "x" }),
        },
      ),
    );
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
  });
});

describe("worst-case audit size", () => {
  const uuid = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const keys = (offset: number) =>
    Array.from(
      { length: 10 },
      (_, i) => `products/${uuid(1)}/${uuid(offset + i)}.webp`,
    );

  test("a maximum non-ASCII description change plus every other product field fits 16 KiB", async () => {
    // 2000 characters at 3 UTF-8 bytes each is exactly the 6000-byte cap.
    const before = {
      name: "あ".repeat(120),
      slug: "a".repeat(200),
      description: "あ".repeat(2000),
      productType: "a".repeat(40),
      imageKeys: keys(100),
    };
    const after = {
      name: "い".repeat(120),
      slug: "b".repeat(200),
      description: "い".repeat(1999) + "\n",
      productType: "b".repeat(40),
      imageKeys: keys(200),
    };
    expect(new TextEncoder().encode(before.description).length).toBe(6000);
    const changes = auditChanges(before, after);
    expect(Object.keys(changes)).toHaveLength(5);

    await asActor(admin(), (tx) =>
      writeAudit(
        tx,
        { adminUserId, role: "admin" },
        {
          action: "product.update",
          entity: "product",
          entityId: uuid(9),
          changes,
        },
      ),
    );
    const [row] = await db
      .select({
        size: sql<number>`pg_column_size(${adminAuditLog.changes})`,
      })
      .from(adminAuditLog);
    expect(row?.size).toBeLessThanOrEqual(16384);
  });
});
