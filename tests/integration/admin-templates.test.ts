import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError } from "@/server/auth/errors";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import {
  adminAuditLog,
  adminUsers,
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

const { createAdminTemplate, updateAdminTemplate } =
  await import("@/server/services/admin-catalog/templates");
const { createPublicCatalogService } =
  await import("@/server/services/public-catalog");
const { writeAudit } = await import("@/server/services/audit");

const { db, close } = connectAsOwner();
afterAll(close);

const [canvas] = FIXED_CATEGORIES;
let admin: Parameters<typeof createAdminTemplate>[0];
let staff: Parameters<typeof createAdminTemplate>[0];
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
const keyFor = (productId: string, n = 1) =>
  `templates/${productId}/00000000-0000-4000-8000-00000000000${n}.png`;
const printArea = { x: 0, y: 0, width: 1200, height: 1600 };
const input = (productId: string, over = {}) => ({
  variantLabel: "Standard",
  templateImageKey: keyFor(productId),
  printArea,
  bleedPx: 30,
  edgeMode: "wrap" as const,
  ...over,
});

async function seedTemplate(
  productId: string,
  over: Partial<typeof productTemplates.$inferInsert> = {},
) {
  counter += 1;
  const [row] = await db
    .insert(productTemplates)
    .values({
      productId,
      variantLabel: `Variant ${counter}`,
      templateImageKey: keyFor(productId, 2),
      printArea,
      bleedPx: 30,
      edgeMode: "wrap",
      ...over,
    })
    .returning();
  if (!row) throw new Error("seed failed");
  return row;
}
async function templateRow(id: string) {
  const [row] = await db
    .select()
    .from(productTemplates)
    .where(eq(productTemplates.id, id));
  if (!row) throw new Error("template missing");
  return row;
}
const templateCount = async () =>
  (await db.select().from(productTemplates)).length;
const patch = async (
  productId: string,
  templateId: string,
  changes: Parameters<typeof updateAdminTemplate>[3],
) =>
  updateAdminTemplate(
    admin,
    productId,
    templateId,
    changes,
    iso((await templateRow(templateId)).updatedAt),
  );

describe("createAdminTemplate", () => {
  test("creates a template for every size and audits template.create", async () => {
    const product = await seedProduct();
    const template = await createAdminTemplate(
      admin,
      product.id,
      input(product.id),
    );
    expect(template).toMatchObject({
      sizeId: null,
      variantLabel: "Standard",
      templateImageKey: keyFor(product.id),
      templateImageUrl: `https://storage.invalid/product-images/${keyFor(product.id)}`,
      printArea,
      bleedPx: 30,
      edgeMode: "wrap",
      thicknessMm: null,
      material: null,
      sortOrder: 0,
      active: true,
    });
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "template.create",
      entityType: "template",
      entityId: template.id,
      adminUserId: admin.adminUserId,
      actorRole: "admin",
    });
    expect(rows[0]?.changes).toMatchObject({
      after: { variantLabel: "Standard", sizeId: null, edgeMode: "wrap" },
    });
  });

  test("creates a template for one size, with thickness and material", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id);
    const template = await createAdminTemplate(
      admin,
      product.id,
      input(product.id, {
        sizeId: size.id,
        thicknessMm: 18.5,
        material: "Pine",
        sortOrder: 3,
      }),
    );
    expect(template).toMatchObject({
      sizeId: size.id,
      thicknessMm: 18.5,
      material: "Pine",
      sortOrder: 3,
    });
  });

  test("a quote product is a rule_violation: no row and no audit row", async () => {
    const product = await seedProduct({ purchaseMode: "quote" });
    await expectCode(
      createAdminTemplate(admin, product.id, input(product.id)),
      "rule_violation",
    );
    expect(await templateCount()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  test("a size of another product or an unknown size is invalid_input", async () => {
    const product = await seedProduct();
    const other = await seedProduct();
    const foreign = await seedSize(other.id);
    await expectCode(
      createAdminTemplate(
        admin,
        product.id,
        input(product.id, { sizeId: foreign.id }),
      ),
      "invalid_input",
    );
    await expectCode(
      createAdminTemplate(
        admin,
        product.id,
        input(product.id, { sizeId: "99999999-9999-4999-8999-999999999999" }),
      ),
      "invalid_input",
    );
    expect(await templateCount()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  test("an unknown product is not_found", async () => {
    const id = "99999999-9999-4999-8999-999999999999";
    await expectCode(createAdminTemplate(admin, id, input(id)), "not_found");
  });

  test("a duplicate (size, variantLabel) is label_taken, including two every-size templates", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id);
    const other = await seedSize(product.id);
    await createAdminTemplate(admin, product.id, input(product.id));
    await expectCode(
      createAdminTemplate(admin, product.id, input(product.id)),
      "label_taken",
    );
    await createAdminTemplate(
      admin,
      product.id,
      input(product.id, { sizeId: size.id }),
    );
    await expectCode(
      createAdminTemplate(
        admin,
        product.id,
        input(product.id, { sizeId: size.id }),
      ),
      "label_taken",
    );
    await createAdminTemplate(
      admin,
      product.id,
      input(product.id, { sizeId: other.id }),
    );
    expect(await templateCount()).toBe(3);
    expect(await audits()).toHaveLength(3);
  });

  test("staff are refused before anything is written", async () => {
    const product = await seedProduct();
    await expect(
      createAdminTemplate(staff, product.id, input(product.id)),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await templateCount()).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  test("a failing audit write rolls the template back", async () => {
    const product = await seedProduct();
    vi.mocked(writeAudit).mockRejectedValueOnce(new Error("audit failed"));
    await expect(
      createAdminTemplate(admin, product.id, input(product.id)),
    ).rejects.toThrow("audit failed");
    expect(await templateCount()).toBe(0);
  });

  test("the public detail still answers for a product with an admin-created template", async () => {
    const product = await seedActiveBuyProduct();
    await seedSize(product.id);
    await createAdminTemplate(admin, product.id, input(product.id));
    const detail = await createPublicCatalogService({
      productImageUrl: (bucket, key) =>
        `https://storage.invalid/${bucket}/${key}`,
    }).getProduct(product.slug);
    expect(detail.templates).toHaveLength(1);
    expect(detail.templates[0]).toMatchObject({
      variantLabel: "Standard",
      edgeMode: "wrap",
      sizeId: null,
    });
  });
});

describe("updateAdminTemplate", () => {
  test("edits fields and audits only what changed", async () => {
    const product = await seedProduct();
    const template = await seedTemplate(product.id, { bleedPx: 30 });
    const before = await templateRow(template.id);
    const result = await patch(product.id, template.id, {
      bleedPx: 40,
      printArea: { x: 10, y: 10, width: 500, height: 500 },
    });
    expect(result).toMatchObject({
      bleedPx: 40,
      printArea: { x: 10, y: 10, width: 500, height: 500 },
    });
    expect(result.updatedAt > iso(before.updatedAt)).toBe(true);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "template.update",
      entityId: template.id,
      changes: {
        bleedPx: { from: 30, to: 40 },
        printArea: {
          from: printArea,
          to: { x: 10, y: 10, width: 500, height: 500 },
        },
      },
    });
  });

  test("moves a template to a size of the same product and back to every size", async () => {
    const product = await seedProduct();
    const size = await seedSize(product.id);
    const template = await seedTemplate(product.id);
    expect(
      (await patch(product.id, template.id, { sizeId: size.id })).sizeId,
    ).toBe(size.id);
    expect(
      (await patch(product.id, template.id, { sizeId: null })).sizeId,
    ).toBeNull();
  });

  test("a body sizeId from another product is invalid_input and changes nothing", async () => {
    const product = await seedProduct();
    const other = await seedProduct();
    const foreign = await seedSize(other.id);
    const template = await seedTemplate(product.id);
    const before = await templateRow(template.id);
    await expectCode(
      patch(product.id, template.id, { sizeId: foreign.id }),
      "invalid_input",
    );
    expect(await templateRow(template.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a templateId of another product in the URL is not_found and changes nothing", async () => {
    const product = await seedProduct();
    const other = await seedProduct();
    const foreign = await seedTemplate(other.id);
    const before = await templateRow(foreign.id);
    await expectCode(
      updateAdminTemplate(
        admin,
        product.id,
        foreign.id,
        { bleedPx: 1 },
        iso(before.updatedAt),
      ),
      "not_found",
    );
    expect(await templateRow(foreign.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a duplicate (size, variantLabel) is label_taken", async () => {
    const product = await seedProduct();
    await seedTemplate(product.id, { variantLabel: "Taken" });
    const template = await seedTemplate(product.id, { variantLabel: "Mine" });
    await expectCode(
      patch(product.id, template.id, { variantLabel: "Taken" }),
      "label_taken",
    );
    expect((await templateRow(template.id)).variantLabel).toBe("Mine");
  });

  test("active: false archives with template.archive, keeps the row, and active: true restores", async () => {
    const product = await seedProduct();
    const template = await seedTemplate(product.id);
    expect(
      (await patch(product.id, template.id, { active: false })).active,
    ).toBe(false);
    expect((await templateRow(template.id)).active).toBe(false);
    expect(
      (await patch(product.id, template.id, { active: true })).active,
    ).toBe(true);
    expect((await audits()).map((row) => row.action)).toEqual([
      "template.archive",
      "template.restore",
    ]);
  });

  test("a stale write is stale_write and writes nothing", async () => {
    const product = await seedProduct();
    const template = await seedTemplate(product.id);
    const before = await templateRow(template.id);
    await expectCode(
      updateAdminTemplate(
        admin,
        product.id,
        template.id,
        { bleedPx: 1 },
        "2020-01-01T00:00:00.000Z",
      ),
      "stale_write",
    );
    expect(await templateRow(template.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a no-op PATCH keeps updatedAt and writes no audit row", async () => {
    const product = await seedProduct();
    const template = await seedTemplate(product.id);
    const before = await templateRow(template.id);
    const result = await patch(product.id, template.id, {
      variantLabel: before.variantLabel,
      printArea: { ...printArea },
      edgeMode: "wrap",
    });
    expect(result.updatedAt).toBe(iso(before.updatedAt));
    expect((await templateRow(template.id)).updatedAt).toEqual(
      before.updatedAt,
    );
    expect(await audits()).toHaveLength(0);
  });

  test("staff are refused and nothing changes", async () => {
    const product = await seedProduct();
    const template = await seedTemplate(product.id);
    const before = await templateRow(template.id);
    await expect(
      updateAdminTemplate(
        staff,
        product.id,
        template.id,
        { bleedPx: 1 },
        iso(before.updatedAt),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await templateRow(template.id)).toEqual(before);
    expect(await audits()).toHaveLength(0);
  });

  test("a failing audit write rolls the change back", async () => {
    const product = await seedProduct();
    const template = await seedTemplate(product.id);
    const before = await templateRow(template.id);
    vi.mocked(writeAudit).mockRejectedValueOnce(new Error("audit failed"));
    await expect(
      patch(product.id, template.id, { bleedPx: 99 }),
    ).rejects.toThrow("audit failed");
    expect(await templateRow(template.id)).toEqual(before);
  });
});
