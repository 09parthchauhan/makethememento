import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError } from "@/server/auth/errors";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import {
  adminAuditLog,
  adminUsers,
  products,
  productSizes,
} from "@/server/db/schema";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";
import type * as AuditModule from "@/server/services/audit";

import { connectAsOwner, type TestDb, type TestTx } from "./db";
import { FIXED_CATEGORIES, resetData } from "./fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
vi.mock("@/server/storage/service", () => ({
  createStorageService: () => ({
    productImageUrl: (bucket: string, key: string) =>
      `https://storage.invalid/${bucket}/${key}`,
  }),
}));

let sessionDb: TestDb | undefined;
let isolationLevel: "repeatable read" | undefined;
vi.mock("@/server/db/client", () => ({
  withDbActor: vi.fn(
    <T>(actor: DbActor, fn: (tx: TestTx) => Promise<T>): Promise<T> =>
      (sessionDb ?? db).transaction(
        async (tx) => {
          await tx.execute(sql`set local role mm_app`);
          await tx.execute(actorSettingsQuery(actor));
          return fn(tx);
        },
        isolationLevel ? { isolationLevel } : undefined,
      ),
  ),
}));
vi.mock("@/server/services/audit", async (importOriginal) => {
  const actual = await importOriginal<typeof AuditModule>();
  return { ...actual, writeAudit: vi.fn(actual.writeAudit) };
});

const { createAdminSize, updateAdminSize } =
  await import("@/server/services/admin-catalog/sizes");
const { updateAdminProduct } =
  await import("@/server/services/admin-catalog/products");
const { writeAudit } = await import("@/server/services/audit");
const auditActual = await vi.importActual<typeof AuditModule>(
  "@/server/services/audit",
);

const { db, close } = connectAsOwner();
const second = connectAsOwner();
const holder = connectAsOwner();
const monitor = connectAsOwner();
afterAll(async () => {
  await close();
  await second.close();
  await holder.close();
  await monitor.close();
});

const [canvas] = FIXED_CATEGORIES;
let admin: Parameters<typeof createAdminSize>[0];
let staff: Parameters<typeof createAdminSize>[0];
let counter = 0;

beforeEach(async () => {
  sessionDb = undefined;
  isolationLevel = undefined;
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

const iso = (date: Date) => date.toISOString();
const audits = () => db.select().from(adminAuditLog);
const imageKey = (productId: string) =>
  `products/${productId}/00000000-0000-4000-8000-000000000001.webp`;

async function seedProduct(over: Partial<typeof products.$inferInsert> = {}) {
  counter += 1;
  const [row] = await db
    .insert(products)
    .values({
      categoryId: canvas.id,
      slug: `product-${counter}`,
      name: `Product ${counter}`,
      description: "",
      productType: "canvas",
      active: false,
      ...over,
    })
    .returning();
  if (!row) throw new Error("seed failed");
  return row;
}
async function seedActiveBuyProduct() {
  const product = await seedProduct();
  await db
    .update(products)
    .set({ imageKeys: [imageKey(product.id)], active: true })
    .where(eq(products.id, product.id));
  return product;
}
async function seedSize(
  productId: string,
  over: Partial<typeof productSizes.$inferInsert> = {},
) {
  counter += 1;
  const [row] = await db
    .insert(productSizes)
    .values({
      productId,
      label: `Size ${counter}`,
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
      ...over,
    })
    .returning();
  if (!row) throw new Error("seed failed");
  return row;
}
async function sizeRow(id: string) {
  const [row] = await db
    .select()
    .from(productSizes)
    .where(eq(productSizes.id, id));
  if (!row) throw new Error("size missing");
  return row;
}
const sizeCount = async () => (await db.select().from(productSizes)).length;
async function expectCode(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AdminCatalogError);
  expect(error).toMatchObject({ code });
}
const patch = async (
  productId: string,
  sizeId: string,
  changes: Parameters<typeof updateAdminSize>[3],
) =>
  updateAdminSize(
    admin,
    productId,
    sizeId,
    changes,
    iso((await sizeRow(sizeId)).updatedAt),
  );

const newSize = {
  label: "12 x 16 in",
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 4900,
};

describe("createAdminSize", () => {
  test("creates an active size for a buy product and audits size.create", async () => {
    const product = await seedProduct();
    const size = await createAdminSize(admin, product.id, {
      ...newSize,
      attributes: { shape: "Circle" },
    });
    expect(size).toMatchObject({
      label: "12 x 16 in",
      priceUsdCents: 4900,
      currency: "USD",
      active: true,
      sortOrder: 0,
      attributes: { shape: "Circle" },
    });
    expect(Object.keys(size).sort()).toEqual(
      [
        "active",
        "attributes",
        "compareAtPriceUsdCents",
        "createdAt",
        "currency",
        "heightIn",
        "id",
        "label",
        "priceUsdCents",
        "sortOrder",
        "updatedAt",
        "widthIn",
      ].sort(),
    );
    expect(size.compareAtPriceUsdCents).toBeNull();
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "size.create",
      entityType: "size",
      entityId: size.id,
      adminUserId: admin.adminUserId,
      actorRole: "admin",
    });
    expect(rows[0]?.changes).toMatchObject({
      after: { label: "12 x 16 in", priceUsdCents: 4900 },
    });
  });

  test("honours active: false and sortOrder", async () => {
    const product = await seedProduct();
    const size = await createAdminSize(admin, product.id, {
      ...newSize,
      active: false,
      sortOrder: 4,
    });
    expect(size).toMatchObject({ active: false, sortOrder: 4 });
  });

  test("a quote product is a rule_violation: no row and no audit row", async () => {
    const product = await seedProduct({ purchaseMode: "quote" });
    await expectCode(
      createAdminSize(admin, product.id, newSize),
      "rule_violation",
    );
    await expectCode(
      createAdminSize(admin, product.id, { ...newSize, active: false }),
      "rule_violation",
    );
    expect(await sizeCount()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  test("an unknown product is not_found", async () => {
    await expectCode(
      createAdminSize(admin, "99999999-9999-4999-8999-999999999999", newSize),
      "not_found",
    );
  });

  test("a duplicate label in the product is label_taken; the same label in another product is fine", async () => {
    const product = await seedProduct();
    const other = await seedProduct();
    await createAdminSize(admin, product.id, newSize);
    await expectCode(
      createAdminSize(admin, product.id, newSize),
      "label_taken",
    );
    expect(await sizeCount()).toBe(1);
    expect(await audits()).toHaveLength(1);
    await createAdminSize(admin, other.id, newSize);
    expect(await sizeCount()).toBe(2);
  });

  test("a purchase_mode guard error (23514) from the database is a rule_violation", async () => {
    const product = await seedProduct();
    isolationLevel = "repeatable read";
    await expectCode(
      createAdminSize(admin, product.id, newSize),
      "rule_violation",
    );
    expect(await sizeCount()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  test("staff are refused before anything is written", async () => {
    const product = await seedProduct();
    await expect(
      createAdminSize(staff, product.id, newSize),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await sizeCount()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  test("a failing audit write rolls the size back", async () => {
    const product = await seedProduct();
    vi.mocked(writeAudit).mockRejectedValueOnce(new Error("audit failed"));
    await expect(createAdminSize(admin, product.id, newSize)).rejects.toThrow(
      "audit failed",
    );
    expect(await sizeCount()).toBe(0);
  });
});

describe("updateAdminSize", () => {
  test("a price change is audited with the old and new cents", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id, { priceUsdCents: 4900 });
    const before = await sizeRow(size.id);
    const result = await patch(product.id, size.id, { priceUsdCents: 5100 });
    expect(result.priceUsdCents).toBe(5100);
    expect(result.updatedAt > iso(before.updatedAt)).toBe(true);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "size.update",
      entityId: size.id,
      changes: { priceUsdCents: { from: 4900, to: 5100 } },
    });
  });

  test("attributes are replaced as a whole map", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id, {
      attributes: { shape: "Circle", pack: "3" },
    });
    const result = await patch(product.id, size.id, {
      attributes: { hardware: "With Base" },
    });
    expect(result.attributes).toEqual({ hardware: "With Base" });
    expect((await sizeRow(size.id)).attributes).toEqual({
      hardware: "With Base",
    });
    const cleared = await patch(product.id, size.id, { attributes: {} });
    expect(cleared.attributes).toEqual({});
  });

  test("a size id from another product is not_found and changes nothing", async () => {
    const product = await seedProduct();
    const other = await seedProduct();
    const foreign = await seedSize(other.id);
    const before = await sizeRow(foreign.id);
    await expectCode(
      updateAdminSize(
        admin,
        product.id,
        foreign.id,
        { priceUsdCents: 1 },
        iso(before.updatedAt),
      ),
      "not_found",
    );
    expect(await sizeRow(foreign.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("an unknown product or size is not_found", async () => {
    const product = await seedProduct();
    const stamp = new Date().toISOString();
    await expectCode(
      updateAdminSize(
        admin,
        product.id,
        "99999999-9999-4999-8999-999999999999",
        { label: "x" },
        stamp,
      ),
      "not_found",
    );
    await expectCode(
      updateAdminSize(
        admin,
        "99999999-9999-4999-8999-999999999999",
        "88888888-8888-4888-8888-888888888888",
        { label: "x" },
        stamp,
      ),
      "not_found",
    );
  });

  test("a duplicate label is label_taken and changes nothing", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { label: "Taken" });
    const size = await seedSize(product.id, { label: "Mine" });
    const before = await sizeRow(size.id);
    await expectCode(
      patch(product.id, size.id, { label: "Taken" }),
      "label_taken",
    );
    expect(await sizeRow(size.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a stale write is stale_write and writes nothing", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id);
    const before = await sizeRow(size.id);
    await expectCode(
      updateAdminSize(
        admin,
        product.id,
        size.id,
        { label: "New" },
        "2020-01-01T00:00:00.000Z",
      ),
      "stale_write",
    );
    expect(await sizeRow(size.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a no-op PATCH returns the current size, keeps updatedAt and writes no audit row", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id, { attributes: { a: "1" } });
    const before = await sizeRow(size.id);
    const result = await patch(product.id, size.id, {
      label: before.label,
      priceUsdCents: before.priceUsdCents,
      attributes: { a: "1" },
    });
    expect(result.updatedAt).toBe(iso(before.updatedAt));
    expect((await sizeRow(size.id)).updatedAt).toEqual(before.updatedAt);
    expect(await audits()).toHaveLength(0);
  });

  test("staff are refused and nothing changes", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id);
    const before = await sizeRow(size.id);
    await expect(
      updateAdminSize(
        staff,
        product.id,
        size.id,
        { label: "New" },
        iso(before.updatedAt),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await sizeRow(size.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a failing audit write rolls the change back", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id);
    const before = await sizeRow(size.id);
    vi.mocked(writeAudit).mockRejectedValueOnce(new Error("audit failed"));
    await expect(patch(product.id, size.id, { label: "New" })).rejects.toThrow(
      "audit failed",
    );
    expect(await sizeRow(size.id)).toEqual(before);
  });
});

describe("archiving and restoring a size", () => {
  test("archiving keeps the row, audits size.archive and restoring audits size.restore", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id);
    const archived = await patch(product.id, size.id, { active: false });
    expect(archived.active).toBe(false);
    expect((await sizeRow(size.id)).active).toBe(false);
    const restored = await patch(product.id, size.id, { active: true });
    expect(restored.active).toBe(true);
    expect((await audits()).map((row) => row.action)).toEqual([
      "size.archive",
      "size.restore",
    ]);
  });

  test("the last active size of an ACTIVE buy product cannot be archived", async () => {
    const product = await seedActiveBuyProduct();
    const size = await seedSize(product.id);
    await expectCode(
      patch(product.id, size.id, { active: false }),
      "rule_violation",
    );
    expect((await sizeRow(size.id)).active).toBe(true);
    expect(await audits()).toHaveLength(0);
  });

  test("another active size, or an inactive product, allows archiving the last one", async () => {
    const active = await seedActiveBuyProduct();
    const one = await seedSize(active.id);
    await seedSize(active.id);
    await patch(active.id, one.id, { active: false });
    expect((await sizeRow(one.id)).active).toBe(false);

    const inactive = await seedProduct();
    const only = await seedSize(inactive.id);
    await patch(inactive.id, only.id, { active: false });
    expect((await sizeRow(only.id)).active).toBe(false);
  });

  test("an archived size on a quote product stays editable but cannot be restored", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id, { active: false });
    await db
      .update(products)
      .set({ purchaseMode: "quote" })
      .where(eq(products.id, product.id));
    const edited = await patch(product.id, size.id, { label: "Renamed" });
    expect(edited.label).toBe("Renamed");
    await expectCode(
      patch(product.id, size.id, { active: true }),
      "rule_violation",
    );
    expect((await sizeRow(size.id)).active).toBe(false);
  });
});

// The customer always pays priceUsdCents; the compare-at price is only a
// crossed-out reference. The database refuses a compare-at that is not above
// the price, and the service refuses an active size with no compare-at price
// while its product has the feature switched on.
describe("compare-at price", () => {
  const enabledProduct = async (over: Record<string, unknown> = {}) => {
    const product = await seedProduct(over);
    await db
      .update(products)
      .set({ compareAtEnabled: true })
      .where(eq(products.id, product.id));
    return product;
  };

  test("a create stores it and audits it with the other created fields", async () => {
    const product = await seedProduct();
    const size = await createAdminSize(admin, product.id, {
      ...newSize,
      compareAtPriceUsdCents: 9800,
    });
    expect(size.compareAtPriceUsdCents).toBe(9800);
    expect((await sizeRow(size.id)).compareAtPriceUsdCents).toBe(9800);
    expect((await audits())[0]?.changes).toMatchObject({
      after: { priceUsdCents: 4900, compareAtPriceUsdCents: 9800 },
    });
  });

  test("a patch audits the old and new compare-at values and can clear it", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    const raised = await patch(product.id, size.id, {
      compareAtPriceUsdCents: 9900,
    });
    expect(raised.compareAtPriceUsdCents).toBe(9900);
    const cleared = await patch(product.id, size.id, {
      compareAtPriceUsdCents: null,
    });
    expect(cleared.compareAtPriceUsdCents).toBeNull();
    expect((await audits()).map((row) => row.changes)).toEqual([
      { compareAtPriceUsdCents: { from: 9800, to: 9900 } },
      { compareAtPriceUsdCents: { from: 9900, to: null } },
    ]);
  });

  describe("a compare-at price must stay above the price", () => {
    test("a create with a compare-at at or below the price is invalid_input", async () => {
      const product = await seedProduct();
      await expectCode(
        createAdminSize(admin, product.id, {
          ...newSize,
          compareAtPriceUsdCents: 4900,
        }),
        "invalid_input",
      );
      await expectCode(
        createAdminSize(admin, product.id, {
          ...newSize,
          compareAtPriceUsdCents: 4899,
        }),
        "invalid_input",
      );
      expect(await sizeCount()).toBe(0);
      expect(await audits()).toHaveLength(0);
    });

    test("a price raised to or above the stored compare-at is invalid_input", async () => {
      const product = await seedProduct();
      const size = await seedSize(product.id, {
        priceUsdCents: 4900,
        compareAtPriceUsdCents: 9800,
      });
      const before = await sizeRow(size.id);
      await expectCode(
        patch(product.id, size.id, { priceUsdCents: 9800 }),
        "invalid_input",
      );
      await expectCode(
        patch(product.id, size.id, { priceUsdCents: 9900 }),
        "invalid_input",
      );
      expect(await sizeRow(size.id)).toEqual(before);
      expect(await audits()).toHaveLength(0);
    });

    test("a compare-at lowered to or below the stored price is invalid_input", async () => {
      const product = await seedProduct();
      const size = await seedSize(product.id, {
        priceUsdCents: 4900,
        compareAtPriceUsdCents: 9800,
      });
      await expectCode(
        patch(product.id, size.id, { compareAtPriceUsdCents: 4900 }),
        "invalid_input",
      );
      expect((await sizeRow(size.id)).compareAtPriceUsdCents).toBe(9800);
    });

    test("both may move together as long as the compare-at stays above", async () => {
      const product = await seedProduct();
      const size = await seedSize(product.id, {
        priceUsdCents: 4900,
        compareAtPriceUsdCents: 9800,
      });
      const result = await patch(product.id, size.id, {
        priceUsdCents: 12000,
        compareAtPriceUsdCents: 15000,
      });
      expect(result).toMatchObject({
        priceUsdCents: 12000,
        compareAtPriceUsdCents: 15000,
      });
    });
  });

  describe("while the product has compare-at switched on", () => {
    test("creating an active size without a compare-at is a rule_violation", async () => {
      const product = await enabledProduct();
      await expectCode(
        createAdminSize(admin, product.id, newSize),
        "rule_violation",
      );
      expect(await sizeCount()).toBe(0);
      expect(await audits()).toHaveLength(0);
    });

    test("creating an archived size without a compare-at is allowed", async () => {
      const product = await enabledProduct();
      const size = await createAdminSize(admin, product.id, {
        ...newSize,
        active: false,
      });
      expect(size).toMatchObject({
        active: false,
        compareAtPriceUsdCents: null,
      });
    });

    test("creating an active size with a compare-at is allowed", async () => {
      const product = await enabledProduct();
      const size = await createAdminSize(admin, product.id, {
        ...newSize,
        compareAtPriceUsdCents: 9800,
      });
      expect(size.compareAtPriceUsdCents).toBe(9800);
    });

    test("removing the compare-at of an active size is a rule_violation", async () => {
      const product = await enabledProduct();
      const size = await seedSize(product.id, {
        compareAtPriceUsdCents: 9800,
      });
      await expectCode(
        patch(product.id, size.id, { compareAtPriceUsdCents: null }),
        "rule_violation",
      );
      expect((await sizeRow(size.id)).compareAtPriceUsdCents).toBe(9800);
      expect(await audits()).toHaveLength(0);
    });

    test("removing the compare-at of an archived size is allowed", async () => {
      const product = await enabledProduct();
      await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
      const archived = await seedSize(product.id, {
        active: false,
        compareAtPriceUsdCents: 9800,
      });
      const result = await patch(product.id, archived.id, {
        compareAtPriceUsdCents: null,
      });
      expect(result.compareAtPriceUsdCents).toBeNull();
    });

    test("restoring an archived size with no compare-at is a rule_violation", async () => {
      const product = await enabledProduct();
      const size = await seedSize(product.id, { active: false });
      await expectCode(
        patch(product.id, size.id, { active: true }),
        "rule_violation",
      );
      expect((await sizeRow(size.id)).active).toBe(false);
    });

    test("restoring it together with a compare-at is allowed", async () => {
      const product = await enabledProduct();
      const size = await seedSize(product.id, { active: false });
      const result = await patch(product.id, size.id, {
        active: true,
        compareAtPriceUsdCents: 9800,
      });
      expect(result).toMatchObject({
        active: true,
        compareAtPriceUsdCents: 9800,
      });
    });

    test("a plain price change on a size that has a compare-at is allowed", async () => {
      const product = await enabledProduct();
      const size = await seedSize(product.id, {
        compareAtPriceUsdCents: 9800,
      });
      const result = await patch(product.id, size.id, {
        priceUsdCents: 5100,
      });
      expect(result.priceUsdCents).toBe(5100);
    });
  });

  test("with the feature switched off, an active size needs no compare-at", async () => {
    const product = await seedProduct();
    const size = await createAdminSize(admin, product.id, newSize);
    expect(size.compareAtPriceUsdCents).toBeNull();
    const archived = await patch(product.id, size.id, { active: false });
    expect(archived.active).toBe(false);
    const restored = await patch(product.id, size.id, { active: true });
    expect(restored.active).toBe(true);
  });
});

describe("locking", () => {
  const gate = () => {
    let release: () => void = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  };
  const isSettled = async (promise: Promise<unknown>, ms: number) =>
    Promise.race([
      promise.then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
    ]);

  test("a size create waits for an in-flight purchaseMode switch, then is refused", async () => {
    const product = await seedProduct();
    const before = (await db.select().from(products)).find(
      (row) => row.id === product.id,
    );
    if (!before) throw new Error("product");
    const held = gate();
    vi.mocked(writeAudit).mockImplementationOnce(async (...args) => {
      await held.promise;
      return auditActual.writeAudit(...args);
    });
    let switching: Promise<unknown> = Promise.resolve();
    let creating: Promise<unknown> = Promise.resolve();
    try {
      switching = updateAdminProduct(
        admin,
        product.id,
        { purchaseMode: "quote" },
        iso(before.updatedAt),
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      sessionDb = second.db;
      try {
        creating = createAdminSize(admin, product.id, newSize);
      } finally {
        sessionDb = undefined;
      }
      expect(await isSettled(creating, 500)).toBe(false);
      held.release();
      await expect(switching).resolves.toMatchObject({
        purchaseMode: "quote",
      });
      await expectCode(creating, "rule_violation");
      expect(await sizeCount()).toBe(0);
    } finally {
      held.release();
      await Promise.allSettled([switching, creating]);
    }
  });

  // Both writes take the product row with FOR UPDATE, so the size create
  // cannot slip past a compare-at switch that is still in flight.
  test("a size create waits for an in-flight compare-at switch, then is refused", async () => {
    const product = await seedProduct();
    const before = (await db.select().from(products)).find(
      (row) => row.id === product.id,
    );
    if (!before) throw new Error("product");
    const held = gate();
    vi.mocked(writeAudit).mockImplementationOnce(async (...args) => {
      await held.promise;
      return auditActual.writeAudit(...args);
    });
    let switching: Promise<unknown> = Promise.resolve();
    let creating: Promise<unknown> = Promise.resolve();
    try {
      switching = updateAdminProduct(
        admin,
        product.id,
        { compareAtEnabled: true },
        iso(before.updatedAt),
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      sessionDb = second.db;
      try {
        creating = createAdminSize(admin, product.id, newSize);
      } finally {
        sessionDb = undefined;
      }
      expect(await isSettled(creating, 500)).toBe(false);
      held.release();
      await expect(switching).resolves.toMatchObject({
        compareAtEnabled: true,
      });
      await expectCode(creating, "rule_violation");
      expect(await sizeCount()).toBe(0);
    } finally {
      held.release();
      await Promise.allSettled([switching, creating]);
    }
  });

  // A separate pool holds the product row lock until both writes are queued
  // behind it, so they can only run one after the other. Without the lock on
  // either path the unlocked write would not wait and the check below fails.
  async function raceSwitchOnAgainst(
    productId: string,
    otherWrite: () => Promise<unknown>,
  ) {
    const before = (await db.select().from(products)).find(
      (row) => row.id === productId,
    );
    if (!before) throw new Error("product");
    const held = gate();
    const locked = gate();
    const holding = holder.db.transaction(async (tx) => {
      await tx.execute(
        sql`select id from products where id = ${productId} for update`,
      );
      locked.release();
      await held.promise;
    });
    let switching: Promise<unknown> = Promise.resolve();
    let other: Promise<unknown> = Promise.resolve();
    try {
      await locked.promise;
      switching = updateAdminProduct(
        admin,
        productId,
        { compareAtEnabled: true },
        iso(before.updatedAt),
      );
      sessionDb = second.db;
      try {
        other = otherWrite();
      } finally {
        sessionDb = undefined;
      }
      let waiting = 0;
      for (let i = 0; i < 50 && waiting < 2; i += 1) {
        const rows = await monitor.db.execute(sql`
          select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
        `);
        waiting = Number((rows[0] as { waiting: number }).waiting);
        if (waiting < 2)
          await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(waiting).toBe(2);
      expect(await isSettled(switching, 200)).toBe(false);
      expect(await isSettled(other, 200)).toBe(false);
      held.release();
      await holding;
      const results = await Promise.allSettled([switching, other]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find((r) => r.status === "rejected");
      expect(rejected?.reason).toBeInstanceOf(AdminCatalogError);
      expect(rejected?.reason).toMatchObject({ code: "rule_violation" });
    } finally {
      held.release();
      await Promise.allSettled([holding, switching, other]);
    }
    const [product] = await db
      .select()
      .from(products)
      .where(eq(products.id, productId));
    const gaps = (
      await db
        .select()
        .from(productSizes)
        .where(eq(productSizes.productId, productId))
    ).filter((size) => size.active && size.compareAtPriceUsdCents === null);
    expect(product?.compareAtEnabled === true && gaps.length > 0).toBe(false);
  }

  test("removing a size's compare-at races an in-flight switch-on without leaving a gap", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    const target = await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    await raceSwitchOnAgainst(product.id, async () =>
      updateAdminSize(
        admin,
        product.id,
        target.id,
        { compareAtPriceUsdCents: null },
        iso(target.updatedAt),
      ),
    );
  });

  test("restoring an archived size without a compare-at races an in-flight switch-on without leaving a gap", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    const archived = await seedSize(product.id, { active: false });
    await raceSwitchOnAgainst(product.id, async () =>
      updateAdminSize(
        admin,
        product.id,
        archived.id,
        { active: true },
        iso(archived.updatedAt),
      ),
    );
  });
});
