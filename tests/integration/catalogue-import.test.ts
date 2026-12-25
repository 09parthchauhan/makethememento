import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import {
  adminAuditLog,
  adminUsers,
  categories,
  products,
  productSizes,
} from "@/server/db/schema";
import {
  applyPlan,
  ImportApplyError,
} from "@/server/services/catalogue-import/apply";

import { connectAsOwner, type TestTx } from "./db";
import { resetData } from "./fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
vi.mock("@/server/storage/service", () => ({
  createStorageService: () => ({
    productImageUrl: (bucket: string, key: string) =>
      `https://storage.invalid/${bucket}/${key}`,
  }),
}));
vi.mock("@/server/db/client", () => ({
  withDbActor: vi.fn(<T>(actor: DbActor, fn: (tx: TestTx) => Promise<T>) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`set local role mm_app`);
      await tx.execute(actorSettingsQuery(actor));
      return fn(tx);
    }),
  ),
}));

const { prepareImport, resolveImportAuth, ImportAdminError } =
  await import("@/server/services/catalogue-import/run");

const { db, close } = connectAsOwner();
afterAll(close);

const csv = readFileSync(
  resolve(process.cwd(), "data/catalogue/launch-catalogue-part1.csv"),
  "utf8",
);
let adminId = "";

beforeEach(async () => {
  await resetData(db);
  const [row] = await db
    .insert(adminUsers)
    .values({ email: "importer@example.test", role: "admin" })
    .returning({ id: adminUsers.id });
  adminId = row?.id ?? "";
});

async function runImport(text = csv) {
  const { plan, services } = await prepareImport(text, adminId);
  return { plan, services, counts: await applyPlan(plan, services) };
}
const auditCount = async (action: string) =>
  (
    await db
      .select()
      .from(adminAuditLog)
      .where(eq(adminAuditLog.action, action))
  ).length;

describe("catalogue import against a real database", () => {
  test("creates exactly 15 products, 357 sizes and 2 quote products without sizes", async () => {
    const { counts } = await runImport();
    expect(counts).toEqual({
      productsCreated: 15,
      productsExisting: 0,
      sizesCreated: 357,
      sizesUpdated: 0,
      sizesUnchanged: 0,
    });
    const rows = await db.select().from(products);
    expect(rows).toHaveLength(15);
    expect(rows.every((p) => !p.active && !p.compareAtEnabled)).toBe(true);
    expect(
      rows.every((p) => p.imageKeys.length === 0 && p.description === ""),
    ).toBe(true);
    const sizes = await db.select().from(productSizes);
    expect(sizes).toHaveLength(357);
    expect(sizes.every((s) => Number.isInteger(s.priceUsdCents))).toBe(true);
    const quote = rows.filter((p) => p.purchaseMode === "quote");
    expect(quote).toHaveLength(2);
    for (const product of quote) {
      expect(sizes.filter((s) => s.productId === product.id)).toHaveLength(0);
    }
  });

  test("writes audit rows as the import admin, plus one import marker per product", async () => {
    await runImport();
    expect(await auditCount("product.create")).toBe(15);
    expect(await auditCount("size.create")).toBe(357);
    expect(await auditCount("product.catalogue_import")).toBe(15);
    const all = await db.select().from(adminAuditLog);
    expect(
      all.every((a) => a.adminUserId === adminId && a.actorRole === "admin"),
    ).toBe(true);
  });

  test("a second run changes nothing and writes no audit rows", async () => {
    await runImport();
    const before = await db.select().from(productSizes);
    const auditBefore = (await db.select().from(adminAuditLog)).length;
    const { counts } = await runImport();
    expect(counts).toEqual({
      productsCreated: 0,
      productsExisting: 15,
      sizesCreated: 0,
      sizesUpdated: 0,
      sizesUnchanged: 357,
    });
    expect(await db.select().from(productSizes)).toEqual(before);
    expect((await db.select().from(adminAuditLog)).length).toBe(auditBefore);
  });

  test("a changed price updates that size and audits the old and new cents", async () => {
    await runImport();
    const lines = csv.split("\n");
    const index = lines.findIndex((line) =>
      line.startsWith("3d-crystal-cubes,"),
    );
    const original = lines[index] ?? "";
    const match = /,(\d+),(\d+),("\{.*\}"|\{\}),(\d+)$/.exec(original);
    const oldPrice = Number(match?.[1]);
    const compareAt = Number(match?.[2]);
    const newPrice = oldPrice + 100;
    expect(newPrice).toBeLessThan(compareAt);
    lines[index] = original.replace(
      `,${oldPrice},${compareAt},`,
      `,${newPrice},${compareAt},`,
    );
    const { counts } = await runImport(lines.join("\n"));
    expect(counts).toMatchObject({
      sizesCreated: 0,
      sizesUpdated: 1,
      sizesUnchanged: 356,
    });
    const updates = await db
      .select()
      .from(adminAuditLog)
      .where(eq(adminAuditLog.action, "size.update"));
    expect(updates).toHaveLength(1);
    expect(updates[0]?.changes).toEqual({
      priceUsdCents: { from: oldPrice, to: newPrice },
    });
    expect(await auditCount("product.catalogue_import")).toBe(16);
  });

  test("sizes that are not in the CSV are left alone", async () => {
    await runImport();
    const [product] = await db
      .select()
      .from(products)
      .where(eq(products.slug, "3d-crystal-cubes"));
    const [extra] = await db
      .insert(productSizes)
      .values({
        productId: product?.id ?? "",
        label: "Hand added",
        widthIn: 1,
        heightIn: 1,
        priceUsdCents: 500,
      })
      .returning();
    await runImport();
    const [after] = await db
      .select()
      .from(productSizes)
      .where(eq(productSizes.id, extra?.id ?? ""));
    expect(after).toEqual(extra);
    expect(await db.select().from(productSizes)).toHaveLength(358);
  });

  test("a failure stops the run; earlier work stays and a re-run finishes the job", async () => {
    const { plan, services } = await prepareImport(csv, adminId);
    let calls = 0;
    const failing = {
      ...services,
      createSize: async (...args: Parameters<typeof services.createSize>) => {
        calls += 1;
        if (calls === 30) throw new Error("boom postgres://secret");
        return services.createSize(...args);
      },
    };
    const error = await applyPlan(plan, failing).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ImportApplyError);
    expect((error as Error).message).not.toContain("secret");
    expect(await db.select().from(productSizes)).toHaveLength(29);
    expect((await db.select().from(products)).length).toBeLessThan(15);

    await runImport();
    expect(await db.select().from(products)).toHaveLength(15);
    expect(await db.select().from(productSizes)).toHaveLength(357);
    expect((await runImport()).counts.sizesCreated).toBe(0);
  });

  test("a category missing from the database fails before anything is written", async () => {
    await db.delete(categories).where(eq(categories.slug, "home-lifestyle"));
    await expect(prepareImport(csv, adminId)).rejects.toThrow();
    expect(await db.select().from(products)).toHaveLength(0);
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
  });

  test("only an enabled admin may be the import actor", async () => {
    const [staff] = await db
      .insert(adminUsers)
      .values({ email: "staff@example.test", role: "staff" })
      .returning({ id: adminUsers.id });
    const [disabled] = await db
      .insert(adminUsers)
      .values({
        email: "gone@example.test",
        role: "admin",
        disabledAt: new Date(),
      })
      .returning({ id: adminUsers.id });
    await expect(resolveImportAuth(staff?.id ?? "")).rejects.toBeInstanceOf(
      ImportAdminError,
    );
    await expect(resolveImportAuth(disabled?.id ?? "")).rejects.toBeInstanceOf(
      ImportAdminError,
    );
    await expect(
      resolveImportAuth("55555555-5555-4555-8555-555555555555"),
    ).rejects.toBeInstanceOf(ImportAdminError);
    await expect(resolveImportAuth(adminId)).resolves.toMatchObject({
      role: "admin",
    });
  });

  test("existing products keep their own fields", async () => {
    await runImport();
    await db
      .update(products)
      .set({ name: "Renamed by admin" })
      .where(eq(products.slug, "statues"));
    await runImport();
    const [row] = await db
      .select()
      .from(products)
      .where(eq(products.slug, "statues"));
    expect(row?.name).toBe("Renamed by admin");
  });
});
