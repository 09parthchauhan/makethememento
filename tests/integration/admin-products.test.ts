import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError } from "@/server/auth/errors";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import {
  adminAuditLog,
  adminUsers,
  categories,
  products,
  productSizes,
  productTemplates,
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

// The real withDbActor on the test database as mm_app. A test can send one
// call to a second connection (sessionDb) to run two real sessions at once;
// the connection is chosen synchronously when the service starts.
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

const {
  createAdminProduct,
  getAdminProduct,
  listAdminProducts,
  updateAdminProduct,
} = await import("@/server/services/admin-catalog/products");
const { updateAdminCategory } =
  await import("@/server/services/admin-catalog/categories");
const { writeAudit } = await import("@/server/services/audit");
const auditActual = await vi.importActual<typeof AuditModule>(
  "@/server/services/audit",
);

const { db, close } = connectAsOwner();
const second = connectAsOwner();
afterAll(async () => {
  await close();
  await second.close();
});

const [canvas, posters] = FIXED_CATEGORIES;
let admin: Parameters<typeof updateAdminProduct>[0];
let staff: Parameters<typeof updateAdminProduct>[0];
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
const imageKey = (productId: string, n: number) =>
  `products/${productId}/00000000-0000-4000-8000-00000000000${n}.webp`;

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
async function withImages(
  over: Partial<typeof products.$inferInsert> = {},
  count = 1,
) {
  const row = await seedProduct(over);
  const keys = Array.from({ length: count }, (_, i) => imageKey(row.id, i + 1));
  await db
    .update(products)
    .set({ imageKeys: keys })
    .where(eq(products.id, row.id));
  return { ...row, imageKeys: keys };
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
async function current(id: string) {
  const [row] = await db.select().from(products).where(eq(products.id, id));
  if (!row) throw new Error("product missing");
  return row;
}
async function archiveCategory(id: string) {
  await db
    .update(categories)
    .set({ active: false })
    .where(eq(categories.id, id));
}
async function expectCode(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AdminCatalogError);
  expect(error).toMatchObject({ code });
}
const patch = async (
  id: string,
  changes: Parameters<typeof updateAdminProduct>[2],
) => updateAdminProduct(admin, id, changes, iso((await current(id)).updatedAt));

const newProduct = {
  categoryId: canvas.id,
  slug: "new-canvas",
  name: "New canvas",
  description: "Line one\nLine two",
  productType: "canvas",
};

describe("createAdminProduct", () => {
  test("creates an inactive buy product with no images and audits create", async () => {
    const result = await createAdminProduct(admin, newProduct);
    expect(result).toMatchObject({
      slug: "new-canvas",
      purchaseMode: "buy",
      active: false,
      imageKeys: [],
      images: [],
      sizes: [],
      templates: [],
      sortOrder: 0,
      category: { id: canvas.id, slug: "canvas-wall-art" },
    });
    const row = await current(result.id);
    expect(row.active).toBe(false);
    expect(result.updatedAt).toBe(iso(row.updatedAt));
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      adminUserId: admin.adminUserId,
      actorRole: "admin",
      action: "product.create",
      entityType: "product",
      entityId: result.id,
      changes: {
        after: {
          slug: "new-canvas",
          purchaseMode: "buy",
          active: false,
          categoryId: canvas.id,
          imageKeys: [],
        },
      },
    });
  });

  test.each(["buy", "quote"] as const)(
    "an explicit purchaseMode %s is stored",
    async (purchaseMode) => {
      const result = await createAdminProduct(admin, {
        ...newProduct,
        purchaseMode,
      });
      expect(result.purchaseMode).toBe(purchaseMode);
      expect((await current(result.id)).purchaseMode).toBe(purchaseMode);
      expect(result.active).toBe(false);
    },
  );

  test("a duplicate slug is slug_taken, with no extra row or audit row", async () => {
    await createAdminProduct(admin, newProduct);
    await expectCode(createAdminProduct(admin, newProduct), "slug_taken");
    expect(await db.select().from(products)).toHaveLength(1);
    expect(await audits()).toHaveLength(1);
  });

  test("an unknown category is invalid_input and creates nothing", async () => {
    await expectCode(
      createAdminProduct(admin, {
        ...newProduct,
        categoryId: "00000000-0000-4000-8000-000000000999",
      }),
      "invalid_input",
    );
    expect(await db.select().from(products)).toHaveLength(0);
    expect(await audits()).toHaveLength(0);
  });

  test("staff are refused before anything is written", async () => {
    await expect(createAdminProduct(staff, newProduct)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await db.select().from(products)).toHaveLength(0);
    expect(await audits()).toHaveLength(0);
  });

  test("a failing audit write rolls the product back", async () => {
    vi.mocked(writeAudit).mockRejectedValueOnce(new Error("audit failed"));
    await expect(createAdminProduct(admin, newProduct)).rejects.toThrow(
      "audit failed",
    );
    expect(await db.select().from(products)).toHaveLength(0);
    expect(await audits()).toHaveLength(0);
  });
});

describe("activation by purchase mode", () => {
  test("buy: without an active size is a rule_violation", async () => {
    const product = await withImages();
    await seedSize(product.id, { active: false });
    await expectCode(patch(product.id, { active: true }), "rule_violation");
    expect((await current(product.id)).active).toBe(false);
    expect(await audits()).toHaveLength(0);
  });

  test("buy: without an image is a rule_violation", async () => {
    const product = await seedProduct();
    await seedSize(product.id);
    await expectCode(patch(product.id, { active: true }), "rule_violation");
  });

  test("buy: in an archived category is a rule_violation", async () => {
    const product = await withImages();
    await seedSize(product.id);
    await archiveCategory(canvas.id);
    await expectCode(patch(product.id, { active: true }), "rule_violation");
  });

  test("buy: with an active size, an image and an active category it activates and audits product.restore", async () => {
    const product = await withImages();
    await seedSize(product.id);
    const result = await patch(product.id, { active: true });
    expect(result.active).toBe(true);
    expect((await current(product.id)).active).toBe(true);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "product.restore",
      changes: { active: { from: false, to: true } },
    });
  });

  test("quote: without an image is a rule_violation", async () => {
    const product = await seedProduct({ purchaseMode: "quote" });
    await expectCode(patch(product.id, { active: true }), "rule_violation");
  });

  test("quote: in an archived category is a rule_violation", async () => {
    const product = await withImages({ purchaseMode: "quote" });
    await archiveCategory(canvas.id);
    await expectCode(patch(product.id, { active: true }), "rule_violation");
  });

  test("quote: with an image and an active category it activates without any size", async () => {
    const product = await withImages({ purchaseMode: "quote" });
    const result = await patch(product.id, { active: true });
    expect(result).toMatchObject({
      active: true,
      purchaseMode: "quote",
      sizes: [],
    });
    expect((await audits())[0]).toMatchObject({ action: "product.restore" });
  });

  test("archiving an active product audits product.archive", async () => {
    const product = await withImages({ purchaseMode: "quote", active: true });
    await patch(product.id, { active: false });
    expect((await audits())[0]).toMatchObject({ action: "product.archive" });
  });
});

describe("purchaseMode changes", () => {
  test("allowed while the product has no active size, audited as a field change", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { active: false });
    const result = await patch(product.id, { purchaseMode: "quote" });
    expect(result.purchaseMode).toBe("quote");
    expect(result.sizes).toHaveLength(1);
    expect((await audits())[0]).toMatchObject({
      action: "product.update",
      changes: { purchaseMode: { from: "buy", to: "quote" } },
    });
    const back = await patch(product.id, { purchaseMode: "buy" });
    expect(back.purchaseMode).toBe("buy");
  });

  test("an active size is a rule_violation and nothing changes", async () => {
    const product = await seedProduct();
    await seedSize(product.id);
    const before = await current(product.id);
    await expectCode(
      patch(product.id, { purchaseMode: "quote" }),
      "rule_violation",
    );
    expect(await current(product.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });
});

describe("database guard errors", () => {
  test("a purchase_mode guard error (23514) from the database maps to rule_violation", async () => {
    // Under REPEATABLE READ the guard refuses every switch to quote, so the
    // service's own checks pass and the database error is what answers.
    const product = await seedProduct({ purchaseMode: "buy" });
    const before = await current(product.id);
    isolationLevel = "repeatable read";
    await expectCode(
      updateAdminProduct(
        admin,
        product.id,
        { purchaseMode: "quote" },
        iso(before.updatedAt),
      ),
      "rule_violation",
    );
    expect(await current(product.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });
});

describe("rules that keep holding for an active product", () => {
  test("moving it to an archived category is a rule_violation", async () => {
    const product = await withImages({ purchaseMode: "quote", active: true });
    await archiveCategory(posters.id);
    await expectCode(
      patch(product.id, { categoryId: posters.id }),
      "rule_violation",
    );
    expect((await current(product.id)).categoryId).toBe(canvas.id);
  });

  test("moving it to an active category works", async () => {
    const product = await withImages({ purchaseMode: "quote", active: true });
    const result = await patch(product.id, { categoryId: posters.id });
    expect(result.category.id).toBe(posters.id);
  });

  test("removing its last image is a rule_violation, removing one of two works", async () => {
    const product = await withImages(
      { purchaseMode: "quote", active: true },
      2,
    );
    const [first] = product.imageKeys;
    if (!first) throw new Error("no key");
    await patch(product.id, { imageKeys: [first] });
    await expectCode(patch(product.id, { imageKeys: [] }), "rule_violation");
    expect((await current(product.id)).imageKeys).toEqual([first]);
  });

  test("any other edit of an active product that already breaks the rule is refused", async () => {
    const product = await seedProduct({ purchaseMode: "quote", active: true });
    await expectCode(patch(product.id, { name: "Renamed" }), "rule_violation");
  });

  test("a PATCH of an inactive product may leave rules unmet", async () => {
    const product = await seedProduct();
    const result = await patch(product.id, {
      name: "Renamed",
      categoryId: posters.id,
    });
    expect(result).toMatchObject({ name: "Renamed", active: false });
  });
});

describe("imageKeys", () => {
  test("reorder and remove work and audit product.images_update", async () => {
    const product = await withImages({}, 3);
    const [a, b, c] = product.imageKeys;
    if (!a || !b || !c) throw new Error("keys");
    const reordered = await patch(product.id, { imageKeys: [c, a, b] });
    expect(reordered.imageKeys).toEqual([c, a, b]);
    expect(reordered.images.map((i) => i.key)).toEqual([c, a, b]);
    expect(reordered.images[0]?.url).toBe(
      `https://storage.invalid/product-images/${c}`,
    );
    const removed = await patch(product.id, { imageKeys: [b] });
    expect(removed.imageKeys).toEqual([b]);
    const rows = await audits();
    expect(rows.map((r) => r.action)).toEqual([
      "product.images_update",
      "product.images_update",
    ]);
    expect(rows[0]?.changes).toEqual({
      imageKeys: { from: [a, b, c], to: [c, a, b] },
    });
  });

  test("adding a new key is a rule_violation, even next to a valid reorder", async () => {
    const product = await withImages({}, 2);
    const [a, b] = product.imageKeys;
    if (!a || !b) throw new Error("keys");
    await expectCode(
      patch(product.id, { imageKeys: [a, imageKey(product.id, 9)] }),
      "rule_violation",
    );
    await expectCode(
      patch(product.id, { imageKeys: [b, a, imageKey(product.id, 9)] }),
      "rule_violation",
    );
    expect((await current(product.id)).imageKeys).toEqual([a, b]);
    expect(await audits()).toHaveLength(0);
  });
});

describe("updateAdminProduct basics", () => {
  test("edits fields, bumps updatedAt and writes only the changed fields", async () => {
    const product = await seedProduct();
    const before = await current(product.id);
    const result = await patch(product.id, {
      name: "Renamed",
      description: "Hi\nthere",
      sortOrder: 5,
      slug: "renamed",
    });
    expect(result).toMatchObject({
      name: "Renamed",
      description: "Hi\nthere",
      sortOrder: 5,
      slug: "renamed",
    });
    const after = await current(product.id);
    expect(after.updatedAt.getTime()).toBeGreaterThan(
      before.updatedAt.getTime(),
    );
    expect(result.updatedAt).toBe(iso(after.updatedAt));
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "product.update",
      changes: {
        name: { from: before.name, to: "Renamed" },
        description: { from: "", to: "Hi\nthere" },
        sortOrder: { from: 0, to: 5 },
        slug: { from: before.slug, to: "renamed" },
      },
    });
    expect(Object.keys(rows[0]?.changes ?? {}).sort()).toEqual([
      "description",
      "name",
      "slug",
      "sortOrder",
    ]);
  });

  test("a duplicate slug is slug_taken and changes nothing", async () => {
    const one = await seedProduct();
    const two = await seedProduct();
    const before = await current(two.id);
    await expectCode(patch(two.id, { slug: one.slug }), "slug_taken");
    expect(await current(two.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("an unknown category is invalid_input", async () => {
    const product = await seedProduct();
    await expectCode(
      patch(product.id, { categoryId: "00000000-0000-4000-8000-000000000999" }),
      "invalid_input",
    );
  });

  test("a stale write is stale_write, changes nothing and writes no audit row", async () => {
    const product = await seedProduct();
    const before = await current(product.id);
    await expectCode(
      updateAdminProduct(
        admin,
        product.id,
        { name: "Stale" },
        iso(new Date(before.updatedAt.getTime() - 1000)),
      ),
      "stale_write",
    );
    expect(await current(product.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a no-op PATCH returns the current record, keeps updatedAt and writes no audit row", async () => {
    const product = await seedProduct();
    const before = await current(product.id);
    const result = await patch(product.id, {
      name: before.name,
      active: false,
      imageKeys: [],
    });
    expect(result.updatedAt).toBe(iso(before.updatedAt));
    expect(await current(product.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("an unknown id is not_found", async () => {
    await expectCode(
      updateAdminProduct(
        admin,
        "00000000-0000-4000-8000-000000000999",
        { name: "x" },
        "2026-01-01T00:00:00.000Z",
      ),
      "not_found",
    );
  });

  test("staff are refused and nothing changes", async () => {
    const product = await seedProduct();
    const before = await current(product.id);
    await expect(
      updateAdminProduct(
        staff,
        product.id,
        { name: "Nope" },
        iso(before.updatedAt),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await current(product.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a failing audit write rolls the product change back", async () => {
    const product = await seedProduct();
    const before = await current(product.id);
    vi.mocked(writeAudit).mockRejectedValueOnce(new Error("audit failed"));
    await expect(
      updateAdminProduct(
        admin,
        product.id,
        { name: "Rolled back" },
        iso(before.updatedAt),
      ),
    ).rejects.toThrow("audit failed");
    expect(await current(product.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("the worst-case audit entry (every audited field at maximum length, 4-byte characters) fits the 16 KiB limit", async () => {
    const emoji = "\u{1F600}";
    const product = await seedProduct({
      description: emoji.repeat(1500),
      name: emoji.repeat(120),
      slug: "a".repeat(200),
      productType: "a".repeat(40),
      sortOrder: 10000,
      active: false,
      purchaseMode: "quote",
    });
    const longKey = (n: number) => `${String(n).repeat(1)}${emoji.repeat(299)}`;
    const before = Array.from({ length: 10 }, (_, i) => longKey(i));
    await db
      .update(products)
      .set({ imageKeys: before })
      .where(eq(products.id, product.id));
    await patch(product.id, {
      categoryId: posters.id,
      description: "\u{1F680}".repeat(1500),
      name: "\u{1F680}".repeat(120),
      slug: "b".repeat(200),
      productType: "b".repeat(40),
      sortOrder: 9999,
      purchaseMode: "buy",
      imageKeys: [...before].reverse(),
    });
    const rows = await audits();
    expect(rows).toHaveLength(1);
    const [size] = await db.execute<{ bytes: number }>(
      sql`select pg_column_size(changes) as bytes from admin_audit_log`,
    );
    expect(Number(size?.bytes)).toBeLessThanOrEqual(16 * 1024);
  });
});

describe("reads", () => {
  test("detail includes archived sizes and templates, raw keys and image urls, for staff too", async () => {
    const product = await withImages({ purchaseMode: "buy" });
    const live = await seedSize(product.id, { sortOrder: 1 });
    const archived = await seedSize(product.id, {
      active: false,
      sortOrder: 2,
      attributes: { shape: "Circle" },
    });
    await db.insert(productTemplates).values({
      productId: product.id,
      productSizeId: archived.id,
      variantLabel: "Round",
      templateImageKey: `templates/${product.id}/00000000-0000-4000-8000-000000000001.png`,
      printArea: { x: 0, y: 0, width: 1200, height: 1600 },
      bleedPx: 30,
      edgeMode: "wrap",
      active: false,
    });
    for (const actor of [admin, staff]) {
      const detail = await getAdminProduct(actor, product.id);
      expect(detail.purchaseMode).toBe("buy");
      expect(detail.imageKeys).toEqual(product.imageKeys);
      expect(detail.images[0]).toEqual({
        key: product.imageKeys[0],
        url: `https://storage.invalid/product-images/${product.imageKeys[0]}`,
      });
      expect(detail.sizes.map((s) => [s.id, s.active])).toEqual([
        [live.id, true],
        [archived.id, false],
      ]);
      expect(detail.sizes[1]).toMatchObject({
        attributes: { shape: "Circle" },
        currency: "USD",
      });
      expect(detail.templates).toHaveLength(1);
      expect(detail.templates[0]).toMatchObject({
        active: false,
        sizeId: archived.id,
        edgeMode: "wrap",
      });
    }
  });

  test("an unknown id is not_found", async () => {
    await expectCode(
      getAdminProduct(admin, "00000000-0000-4000-8000-000000000999"),
      "not_found",
    );
  });

  test("list filters by category and status, includes archived, and computes summary fields", async () => {
    const buy = await withImages({ slug: "buy-product", active: true }, 2);
    await seedSize(buy.id, { priceUsdCents: 9000 });
    await seedSize(buy.id, { priceUsdCents: 4900 });
    await seedSize(buy.id, { priceUsdCents: 100, active: false });
    const bare = await seedProduct({ slug: "bare-product" });
    const quote = await withImages({
      slug: "quote-product",
      purchaseMode: "quote",
      categoryId: posters.id,
      active: true,
    });

    const all = await listAdminProducts(staff, { status: "all" });
    const bySlug = Object.fromEntries(all.map((p) => [p.slug, p]));
    expect(all).toHaveLength(3);
    expect(bySlug["buy-product"]).toMatchObject({
      id: buy.id,
      purchaseMode: "buy",
      imageCount: 2,
      activeSizeCount: 2,
      fromPriceUsdCents: 4900,
      currency: "USD",
      active: true,
      category: { slug: "canvas-wall-art" },
    });
    expect(bySlug["bare-product"]).toMatchObject({
      id: bare.id,
      imageCount: 0,
      activeSizeCount: 0,
      fromPriceUsdCents: null,
    });
    expect(bySlug["quote-product"]).toMatchObject({
      id: quote.id,
      purchaseMode: "quote",
      fromPriceUsdCents: null,
    });

    expect(
      (await listAdminProducts(admin, { status: "active" }))
        .map((p) => p.slug)
        .sort(),
    ).toEqual(["buy-product", "quote-product"]);
    expect(
      (await listAdminProducts(admin, { status: "archived" })).map(
        (p) => p.slug,
      ),
    ).toEqual(["bare-product"]);
    expect(
      (
        await listAdminProducts(admin, {
          status: "all",
          category: "posters-framed-prints",
        })
      ).map((p) => p.slug),
    ).toEqual(["quote-product"]);
    expect(
      await listAdminProducts(admin, {
        status: "all",
        category: "no-such-category",
      }),
    ).toEqual([]);
  });
});

// Switching compare-at on is only allowed when every active size already has
// a compare-at price. A later gap is refused at the size write (see
// admin-sizes), never by silently switching the product back off.
describe("compareAtEnabled", () => {
  test("a new product starts switched off and reports the flag", async () => {
    const created = await createAdminProduct(admin, newProduct);
    expect(created.compareAtEnabled).toBe(false);
    expect((await current(created.id)).compareAtEnabled).toBe(false);
    expect((await audits())[0]?.changes).toMatchObject({
      after: { compareAtEnabled: false },
    });
  });

  test("switching on is allowed when every active size has a compare-at price", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    await seedSize(product.id, { compareAtPriceUsdCents: 12000 });
    // An archived size without one does not block it.
    await seedSize(product.id, { active: false });
    const result = await patch(product.id, { compareAtEnabled: true });
    expect(result.compareAtEnabled).toBe(true);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "product.update",
      changes: { compareAtEnabled: { from: false, to: true } },
    });
  });

  test("switching on with no sizes at all is allowed", async () => {
    const product = await seedProduct();
    expect(
      (await patch(product.id, { compareAtEnabled: true })).compareAtEnabled,
    ).toBe(true);
  });

  test("switching on is a rule_violation when an active size has none", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    await seedSize(product.id);
    await expectCode(
      patch(product.id, { compareAtEnabled: true }),
      "rule_violation",
    );
    expect((await current(product.id)).compareAtEnabled).toBe(false);
    expect(await audits()).toHaveLength(0);
  });

  test("switching off is always allowed and audited", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    await patch(product.id, { compareAtEnabled: true });
    const off = await patch(product.id, { compareAtEnabled: false });
    expect(off.compareAtEnabled).toBe(false);
    expect((await audits()).map((r) => r.changes)).toEqual([
      { compareAtEnabled: { from: false, to: true } },
      { compareAtEnabled: { from: true, to: false } },
    ]);
  });

  test("an unrelated edit while switched on with a gap is not blocked by the toggle rule", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    await patch(product.id, { compareAtEnabled: true });
    await db.insert(productSizes).values({
      productId: product.id,
      label: "Sneaked in",
      widthIn: 1,
      heightIn: 1,
      priceUsdCents: 1000,
    });
    const renamed = await patch(product.id, { name: "Renamed" });
    expect(renamed).toMatchObject({
      name: "Renamed",
      compareAtEnabled: true,
    });
  });

  test("the detail and the summary both report the flag", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    await patch(product.id, { compareAtEnabled: true });
    expect((await getAdminProduct(staff, product.id)).compareAtEnabled).toBe(
      true,
    );
    const summaries = await listAdminProducts(staff, { status: "all" });
    expect(summaries.map((p) => p.compareAtEnabled)).toEqual([true]);
    expect(Object.keys(summaries[0] ?? {})).not.toContain(
      "fromCompareAtUsdCents",
    );
  });

  test("the detail's sizes carry their compare-at price", async () => {
    const product = await seedProduct();
    await seedSize(product.id, { compareAtPriceUsdCents: 9800 });
    await seedSize(product.id);
    const detail = await getAdminProduct(admin, product.id);
    expect(detail.sizes.map((s) => s.compareAtPriceUsdCents).sort()).toEqual([
      9800,
      null,
    ]);
  });

  test("staff are refused and nothing changes", async () => {
    const product = await seedProduct();
    const before = await current(product.id);
    await expect(
      updateAdminProduct(
        staff,
        product.id,
        { compareAtEnabled: true },
        iso(before.updatedAt),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await current(product.id)).toEqual(before);
  });
});

describe("locking: product activation and category archiving cannot race", () => {
  const gate = () => {
    let release: () => void = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  };
  const onSecondSession = <T>(start: () => Promise<T>): Promise<T> => {
    sessionDb = second.db;
    try {
      return start();
    } finally {
      sessionDb = undefined;
    }
  };
  const isSettled = async (promise: Promise<unknown>, ms: number) =>
    Promise.race([
      promise.then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
    ]);

  // The held transaction is always released, and both calls are awaited, so
  // one failed assertion cannot leave a transaction open and hang the suite.
  test("an activation in flight makes a concurrent category archive wait, then fail", async () => {
    const product = await withImages({ purchaseMode: "quote" });
    const categoryBefore = (
      await db.select().from(categories).where(eq(categories.id, canvas.id))
    )[0];
    if (!categoryBefore) throw new Error("category");
    const held = gate();
    vi.mocked(writeAudit).mockImplementationOnce(async (...args) => {
      await held.promise;
      return auditActual.writeAudit(...args);
    });
    let activation: Promise<unknown> = Promise.resolve();
    let archive: Promise<unknown> = Promise.resolve();
    try {
      activation = patch(product.id, { active: true });
      await new Promise((resolve) => setTimeout(resolve, 300));
      archive = onSecondSession(() =>
        updateAdminCategory(
          admin,
          canvas.id,
          { active: false },
          iso(categoryBefore.updatedAt),
        ),
      );
      expect(await isSettled(archive, 500)).toBe(false);
      held.release();
      await expect(activation).resolves.toMatchObject({ active: true });
      await expectCode(archive, "rule_violation");
      expect(
        (
          await db.select().from(categories).where(eq(categories.id, canvas.id))
        )[0]?.active,
      ).toBe(true);
      expect((await current(product.id)).active).toBe(true);
    } finally {
      held.release();
      await Promise.allSettled([activation, archive]);
    }
  });

  test("a category archive in flight makes a concurrent activation wait, then fail", async () => {
    const product = await withImages({ purchaseMode: "quote" });
    const categoryBefore = (
      await db.select().from(categories).where(eq(categories.id, canvas.id))
    )[0];
    if (!categoryBefore) throw new Error("category");
    const productBefore = await current(product.id);
    const held = gate();
    vi.mocked(writeAudit).mockImplementationOnce(async (...args) => {
      await held.promise;
      return auditActual.writeAudit(...args);
    });
    let archive: Promise<unknown> = Promise.resolve();
    let activation: Promise<unknown> = Promise.resolve();
    try {
      archive = updateAdminCategory(
        admin,
        canvas.id,
        { active: false },
        iso(categoryBefore.updatedAt),
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      activation = onSecondSession(() =>
        updateAdminProduct(
          admin,
          product.id,
          { active: true },
          iso(productBefore.updatedAt),
        ),
      );
      expect(await isSettled(activation, 500)).toBe(false);
      held.release();
      await expect(archive).resolves.toMatchObject({ active: false });
      await expectCode(activation, "rule_violation");
      expect((await current(product.id)).active).toBe(false);
    } finally {
      held.release();
      await Promise.allSettled([archive, activation]);
    }
  });

  test("two sessions editing the same product serialize: one wins, the other is stale", async () => {
    const product = await seedProduct();
    const before = await current(product.id);
    const results = await Promise.allSettled([
      updateAdminProduct(
        admin,
        product.id,
        { name: "A" },
        iso(before.updatedAt),
      ),
      onSecondSession(() =>
        updateAdminProduct(
          admin,
          product.id,
          { name: "B" },
          iso(before.updatedAt),
        ),
      ),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "stale_write" },
    });
    expect(await audits()).toHaveLength(1);
  });

  test("opposite-direction edits do not deadlock: product then category, and category alone", async () => {
    const one = await withImages({ purchaseMode: "quote" });
    const two = await withImages({ purchaseMode: "quote" });
    const oneBefore = await current(one.id);
    const twoBefore = await current(two.id);
    const results = await Promise.allSettled([
      updateAdminProduct(
        admin,
        one.id,
        { active: true, categoryId: posters.id },
        iso(oneBefore.updatedAt),
      ),
      onSecondSession(() =>
        updateAdminProduct(
          admin,
          two.id,
          { active: true },
          iso(twoBefore.updatedAt),
        ),
      ),
    ]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
  });
});
