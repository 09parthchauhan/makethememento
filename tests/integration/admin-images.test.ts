import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError } from "@/server/auth/errors";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import * as schema from "@/server/db/schema";
import {
  adminAuditLog,
  adminUsers,
  products,
  productSizes,
} from "@/server/db/schema";
import type * as AuditModule from "@/server/services/audit";

import { createMemoryProductImageStore } from "../support/memory-product-image-store";
import { jpegWithGps, pngImage, svgBytes } from "../support/synthetic-images";
import { connectAsOwner, type TestTx } from "./db";
import { requireTestDatabaseUrl } from "./database-url";
import { FIXED_CATEGORIES, resetData } from "./fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
vi.mock("@/server/storage/service", () => ({
  createStorageService: () => ({
    productImageUrl: (bucket: string, key: string) =>
      `https://storage.invalid/${bucket}/${key}`,
  }),
}));
vi.mock("@/server/storage/product-image-store", () => ({
  createProductImageStore: () => {
    throw new Error("tests must inject the in-memory store");
  },
}));
vi.mock("@/server/db/client", () => ({
  withDbActor: vi.fn(
    <T>(actor: DbActor, fn: (tx: TestTx) => Promise<T>): Promise<T> =>
      (raceDb ?? db).transaction(async (tx) => {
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

const { uploadProductImage } =
  await import("@/server/services/product-images/upload");
const { updateAdminProduct } =
  await import("@/server/services/admin-catalog/products");
const { createAdminTemplate } =
  await import("@/server/services/admin-catalog/templates");
const { writeAudit } = await import("@/server/services/audit");

const { db, close } = connectAsOwner();
afterAll(close);

// connectAsOwner uses one connection, which would serialise two transactions.
// The race test swaps in a pool with several connections.
let raceDb: ReturnType<typeof drizzle<typeof schema>> | undefined;

const [canvas] = FIXED_CATEGORIES;
type Auth = Parameters<typeof uploadProductImage>[0];
let admin: Auth;
let staff: Auth;
let store: ReturnType<typeof createMemoryProductImageStore>;
let counter = 0;

const uuid =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const existingKey = (productId: string, n: number) =>
  `products/${productId}/00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}.webp`;

beforeEach(async () => {
  await resetData(db);
  store = createMemoryProductImageStore();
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

async function seedProduct(over: Partial<typeof products.$inferInsert> = {}) {
  counter += 1;
  const [row] = await db
    .insert(products)
    .values({
      categoryId: canvas.id,
      slug: `image-product-${counter}`,
      name: `Image product ${counter}`,
      description: "",
      productType: "canvas",
      active: false,
      ...over,
    })
    .returning();
  if (!row) throw new Error("seed failed");
  return row;
}

const productRow = async (id: string) =>
  (await db.select().from(products).where(eq(products.id, id)))[0];
const audits = () => db.select().from(adminAuditLog);
const deps = () => ({ store });

describe("gallery upload", () => {
  test("stores re-encoded WebP under a server key, appends it and audits it", async () => {
    const product = await seedProduct();
    const original = await jpegWithGps();
    const result = await uploadProductImage(
      admin,
      product.id,
      { purpose: "gallery", bytes: original },
      deps(),
    );

    expect(store.objects.size).toBe(1);
    const [[key, stored]] = [...store.objects.entries()] as [
      [string, { bytes: Uint8Array; contentType: string }],
    ];
    expect(key).toMatch(new RegExp(`^products/${product.id}/${uuid}\\.webp$`));
    expect(stored.contentType).toBe("image/webp");
    expect(Buffer.compare(Buffer.from(stored.bytes), original)).not.toBe(0);
    const metadata = await sharp(stored.bytes).metadata();
    expect(metadata.format).toBe("webp");
    expect(metadata.exif).toBeUndefined();

    expect(result.purpose).toBe("gallery");
    if (result.purpose !== "gallery") return;
    expect(result.product.imageKeys).toEqual([key]);
    expect(result.product.images).toEqual([
      { key, url: `https://storage.invalid/product-images/${key}` },
    ]);
    const after = await productRow(product.id);
    expect(after?.imageKeys).toEqual([key]);
    expect(after?.updatedAt.getTime()).toBeGreaterThan(
      product.updatedAt.getTime(),
    );

    const [audit, ...more] = await audits();
    expect(more).toEqual([]);
    expect(audit).toMatchObject({
      adminUserId: admin.adminUserId,
      actorRole: "admin",
      action: "product.images_update",
      entityType: "product",
      entityId: product.id,
    });
    const { createHash } = await import("node:crypto");
    expect(audit?.changes).toEqual({
      imageKeys: { from: [], to: [key] },
      upload: {
        key,
        bytes: stored.bytes.byteLength,
        sha256: createHash("sha256").update(stored.bytes).digest("hex"),
      },
    });
  });

  test("an 11th image is refused and nothing is stored or written", async () => {
    const product = await seedProduct();
    const keys = Array.from({ length: 10 }, (_, i) =>
      existingKey(product.id, i),
    );
    await db
      .update(products)
      .set({ imageKeys: keys })
      .where(eq(products.id, product.id));
    await expect(
      uploadProductImage(
        admin,
        product.id,
        { purpose: "gallery", bytes: await pngImage() },
        deps(),
      ),
    ).rejects.toMatchObject({ code: "rule_violation" });
    expect(store.put).not.toHaveBeenCalled();
    expect((await productRow(product.id))?.imageKeys).toEqual(keys);
    expect(await audits()).toEqual([]);
  });

  test("an upload keeps an active product active", async () => {
    const product = await seedProduct({ imageKeys: [existingKey("x", 1)] });
    await db.insert(productSizes).values({
      productId: product.id,
      label: "12 x 16 in",
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
    });
    await db
      .update(products)
      .set({ active: true, imageKeys: [existingKey(product.id, 1)] })
      .where(eq(products.id, product.id));
    await uploadProductImage(
      admin,
      product.id,
      { purpose: "gallery", bytes: await pngImage() },
      deps(),
    );
    const after = await productRow(product.id);
    expect(after?.active).toBe(true);
    expect(after?.imageKeys).toHaveLength(2);
  });
});

describe("parallel uploads at the 10 image cap", () => {
  test("two uploads at 9 images: one wins, one gets rule_violation and its object is deleted", async () => {
    const product = await seedProduct();
    const keys = Array.from({ length: 9 }, (_, i) =>
      existingKey(product.id, i),
    );
    await db
      .update(products)
      .set({ imageKeys: keys })
      .where(eq(products.id, product.id));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const pool = postgres(requireTestDatabaseUrl(), {
      max: 4,
      prepare: false,
      onnotice: () => {},
    });
    raceDb = drizzle(pool, { schema });
    let release: () => void = () => {};
    const hold = new Promise<void>((resolve) => (release = resolve));
    let holder: Promise<void> | undefined;
    try {
      // Holds the product row lock so both uploads pass the unlocked
      // pre-check at 9 images and then queue on the locked re-check.
      const locked = new Promise<void>((resolve) => {
        holder = raceDb?.transaction(async (tx) => {
          await tx
            .select({ id: products.id })
            .from(products)
            .where(eq(products.id, product.id))
            .for("update");
          resolve();
          await hold;
        });
      });
      await locked;

      const attempt = async () =>
        uploadProductImage(
          admin,
          product.id,
          { purpose: "gallery", bytes: await pngImage() },
          deps(),
        );
      const both = Promise.allSettled([attempt(), attempt()]);

      await vi.waitFor(
        async () => {
          expect(store.put).toHaveBeenCalledTimes(2);
          const [row] = await db.execute<{ waiting: number }>(sql`
            select count(*)::int as waiting from pg_stat_activity
            where wait_event_type = 'Lock' and datname = current_database()`);
          expect(row?.waiting).toBe(2);
        },
        { timeout: 20_000, interval: 50 },
      );
      release();
      const results = await both;

      const won = results.filter((r) => r.status === "fulfilled");
      const lost = results.filter((r) => r.status === "rejected");
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect((lost[0] as PromiseRejectedResult).reason).toMatchObject({
        code: "rule_violation",
      });

      const after = (await productRow(product.id))?.imageKeys ?? [];
      expect(after).toHaveLength(10);
      expect(new Set(after).size).toBe(10);
      const [winnerKey] = after.slice(9) as [string];
      const putKeys = store.put.mock.calls.map(([key]) => key);
      const loserKey = putKeys.find((key) => key !== winnerKey);
      expect(putKeys).toHaveLength(2);
      expect(loserKey).toBeDefined();
      expect(store.remove).toHaveBeenCalledExactlyOnceWith(loserKey);
      expect([...store.objects.keys()]).toEqual([winnerKey]);
      expect(await audits()).toHaveLength(1);
    } finally {
      release();
      await holder?.catch(() => {});
      raceDb = undefined;
      await pool.end();
    }
  });
});

describe("template upload", () => {
  test("stores PNG under templates/{productId}/, changes no product column and audits it", async () => {
    const product = await seedProduct();
    const result = await uploadProductImage(
      admin,
      product.id,
      { purpose: "template", bytes: await jpegWithGps(800, 600) },
      deps(),
    );
    expect(result.purpose).toBe("template");
    if (result.purpose !== "template") return;
    expect(result.key).toMatch(
      new RegExp(`^templates/${product.id}/${uuid}\\.png$`),
    );
    expect(result.url).toBe(
      `https://storage.invalid/product-images/${result.key}`,
    );
    const stored = store.objects.get(result.key);
    expect(stored?.contentType).toBe("image/png");
    expect((await sharp(stored?.bytes).metadata()).format).toBe("png");

    const after = await productRow(product.id);
    expect(after?.imageKeys).toEqual([]);
    expect(after?.updatedAt).toEqual(product.updatedAt);
    const [audit] = await audits();
    expect(audit?.action).toBe("product.template_image_upload");
    expect(audit?.entityId).toBe(product.id);
    expect(Object.keys(audit?.changes ?? {})).toEqual(["upload"]);
    expect(
      (audit?.changes as { upload: Record<string, unknown> }).upload,
    ).toMatchObject({ key: result.key, bytes: stored?.bytes.byteLength });

    const template = await createAdminTemplate(admin, product.id, {
      variantLabel: "Standard",
      templateImageKey: result.key,
      printArea: { x: 0, y: 0, width: 800, height: 600 },
      bleedPx: 0,
      edgeMode: "none",
    });
    expect(template.templateImageKey).toBe(result.key);
  });

  test("returns the stored size; a template over 2400 px is downscaled and says so", async () => {
    const product = await seedProduct();
    const big = await uploadProductImage(
      admin,
      product.id,
      { purpose: "template", bytes: await pngImage(3000, 2000) },
      deps(),
    );
    if (big.purpose !== "template") throw new Error("expected a template");
    expect([big.width, big.height, big.downscaled]).toEqual([2400, 1600, true]);
    const stored = await sharp(store.objects.get(big.key)?.bytes).metadata();
    expect([stored.width, stored.height]).toEqual([2400, 1600]);

    const small = await uploadProductImage(
      admin,
      product.id,
      { purpose: "template", bytes: await pngImage(800, 600) },
      deps(),
    );
    if (small.purpose !== "template") throw new Error("expected a template");
    expect([small.width, small.height, small.downscaled]).toEqual([
      800,
      600,
      false,
    ]);
  });

  test("a quote product's template upload is 409 and stores nothing", async () => {
    const product = await seedProduct({ purchaseMode: "quote" });
    await expect(
      uploadProductImage(
        admin,
        product.id,
        { purpose: "template", bytes: await pngImage() },
        deps(),
      ),
    ).rejects.toMatchObject({ code: "rule_violation" });
    expect(store.put).not.toHaveBeenCalled();
    expect(await audits()).toEqual([]);
  });
});

describe("refusals before storage", () => {
  test("staff are forbidden", async () => {
    const product = await seedProduct();
    await expect(
      uploadProductImage(
        staff,
        product.id,
        { purpose: "gallery", bytes: await pngImage() },
        deps(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(store.put).not.toHaveBeenCalled();
  });

  test("an unknown product is not_found", async () => {
    await expect(
      uploadProductImage(
        admin,
        "99999999-9999-4999-8999-999999999999",
        { purpose: "gallery", bytes: await pngImage() },
        deps(),
      ),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(store.put).not.toHaveBeenCalled();
  });

  test("an invalid image is refused and nothing is stored or written", async () => {
    const product = await seedProduct();
    await expect(
      uploadProductImage(
        admin,
        product.id,
        { purpose: "gallery", bytes: svgBytes },
        deps(),
      ),
    ).rejects.toMatchObject({ code: "unsupported_media_type" });
    expect(store.put).not.toHaveBeenCalled();
    expect(await audits()).toEqual([]);
  });
});

describe("failure handling", () => {
  test("a storage failure writes nothing to the database", async () => {
    const product = await seedProduct();
    store.put.mockRejectedValueOnce(new Error("storage down"));
    await expect(
      uploadProductImage(
        admin,
        product.id,
        { purpose: "gallery", bytes: await pngImage() },
        deps(),
      ),
    ).rejects.toThrow();
    expect((await productRow(product.id))?.imageKeys).toEqual([]);
    expect(await audits()).toEqual([]);
    expect(store.remove).not.toHaveBeenCalled();
  });

  test("a database failure deletes the uploaded object and logs the key only", async () => {
    const product = await seedProduct();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(writeAudit).mockRejectedValueOnce(new TypeError("db down"));
    await expect(
      uploadProductImage(
        admin,
        product.id,
        { purpose: "gallery", bytes: await pngImage() },
        deps(),
      ),
    ).rejects.toThrow();
    const [key] = store.put.mock.calls[0] ?? [];
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(key);
    expect(store.objects.size).toBe(0);
    expect((await productRow(product.id))?.imageKeys).toEqual([]);
    expect(await audits()).toEqual([]);
    const events = log.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(events).toEqual([
      { event: "image_upload_db_failed", key, errorType: "TypeError" },
    ]);
  });

  test("if the cleanup delete also fails, product_image_orphan is logged", async () => {
    const product = await seedProduct();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(writeAudit).mockRejectedValueOnce(new TypeError("db down"));
    store.remove.mockRejectedValueOnce(new Error("storage down"));
    await expect(
      uploadProductImage(
        admin,
        product.id,
        { purpose: "template", bytes: await pngImage() },
        deps(),
      ),
    ).rejects.toThrow();
    const [key] = store.put.mock.calls[0] ?? [];
    const events = log.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(events).toEqual([
      { event: "image_upload_db_failed", key, errorType: "TypeError" },
      { event: "product_image_orphan", key },
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/\.png"|bytes|sha256/);
  });
});

describe("removing images (existing PATCH)", () => {
  test("removing the last image of an active buy product is 409", async () => {
    const product = await seedProduct();
    await db.insert(productSizes).values({
      productId: product.id,
      label: "12 x 16 in",
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
    });
    const [active] = await db
      .update(products)
      .set({ active: true, imageKeys: [existingKey(product.id, 1)] })
      .where(eq(products.id, product.id))
      .returning();
    await expect(
      updateAdminProduct(
        admin,
        product.id,
        { imageKeys: [] },
        active?.updatedAt.toISOString() ?? "",
      ),
    ).rejects.toMatchObject({ code: "rule_violation" });
    expect((await productRow(product.id))?.imageKeys).toEqual([
      existingKey(product.id, 1),
    ]);
  });
});
