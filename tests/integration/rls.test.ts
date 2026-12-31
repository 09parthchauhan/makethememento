import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import type { DbActor } from "@/server/db/actor";
import { insertContactMessage, insertOrder } from "@/server/db/insert";
import {
  addresses,
  adminUsers,
  contactMessages,
  customers,
  designs,
  orderItems,
  orderNotes,
  orders,
  orderStatusHistory,
  payments,
  products,
  productSizes,
  productTemplates,
  sessions,
  webhookEvents,
} from "@/server/db/schema";

import { asApp, connectAsOwner, expectPgError, SQLSTATE } from "./db";
import {
  ALL_TABLES,
  hashOf,
  resetData,
  seedScenario,
  shippingAddress,
  type Scenario,
} from "./fixtures";

const { db, close } = connectAsOwner();
afterAll(close);

let s: Scenario;
beforeEach(async () => {
  await resetData(db);
  s = await seedScenario(db);
});

const totals = {
  subtotalUsdCents: 4900,
  shippingUsdCents: 0,
  taxUsdCents: 0,
  totalUsdCents: 4900,
};

const publicActor: DbActor = { kind: "public" };
const systemActor: DbActor = { kind: "system" };
const customerA = (): DbActor => ({
  kind: "customer",
  customerId: s.customerA.id,
});
const guestA = (guestOrderTokenHash?: string): DbActor => ({
  kind: "guest",
  guestSessionHash: s.guestSessionA,
  ...(guestOrderTokenHash ? { guestOrderTokenHash } : {}),
});
const staff = (): DbActor => ({ kind: "staff", adminUserId: s.staff.id });
const admin = (): DbActor => ({ kind: "admin", adminUserId: s.admin.id });

function ids(rows: { id: string }[]): string[] {
  return rows.map((row) => row.id).sort();
}

async function visibleCount(actor: DbActor | null, table: string) {
  // verification_tokens has a composite key and no id column.
  const column = table === "verification_tokens" ? "identifier" : "id";
  return asApp(db, actor, async (tx) => {
    const result = (await tx.execute(
      sql.raw(`select count(${column})::int as count from ${table}`),
    )) as unknown as { count: number }[];
    return result[0]?.count;
  });
}

const MM_APP_SELECTABLE_TABLES = ALL_TABLES.filter(
  (table) => table !== "admin_two_factor_recovery_codes",
);

describe("without actor settings", () => {
  test.each(MM_APP_SELECTABLE_TABLES)(
    "mm_app sees no rows in %s",
    async (table) => {
      expect(await visibleCount(null, table)).toBe(0);
    },
  );

  test("mm_app has zero direct access to admin_two_factor_recovery_codes for every actor", async () => {
    const actors: (DbActor | null)[] = [
      null,
      publicActor,
      customerA(),
      staff(),
      admin(),
      systemActor,
    ];
    for (const actor of actors) {
      await expectPgError(
        asApp(db, actor, (tx) =>
          tx.execute(
            sql`select count(id)::int as count from admin_two_factor_recovery_codes`,
          ),
        ),
        SQLSTATE.insufficientPrivilege,
      );
    }
  });

  test("mm_app cannot insert even a contact message", async () => {
    await expectPgError(
      asApp(db, null, (tx) =>
        tx.insert(contactMessages).values({
          name: "Visitor",
          email: "visitor@example.test",
          message: "Hello",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });
});

describe("public visitors", () => {
  test("see only active products with their sizes and templates", async () => {
    const seen = await asApp(db, publicActor, async (tx) => ({
      products: await tx.select({ id: products.id }).from(products),
      sizes: await tx.select({ id: productSizes.id }).from(productSizes),
      templates: await tx
        .select({ id: productTemplates.id })
        .from(productTemplates),
    }));
    expect(ids(seen.products)).toEqual([s.activeProduct.id]);
    expect(ids(seen.sizes)).toEqual([s.activeSize.id]);
    expect(ids(seen.templates)).toEqual([s.activeTemplate.id]);
  });

  test.each([
    "customers",
    "accounts",
    "sessions",
    "verification_tokens",
    "admin_users",
    "addresses",
    "designs",
    "orders",
    "order_items",
    "payments",
    "webhook_events",
    "order_status_history",
    "order_notes",
    "contact_messages",
  ])("see no rows in %s", async (table) => {
    expect(await visibleCount(publicActor, table)).toBe(0);
  });

  test("cannot link a contact message to an order", async () => {
    await expectPgError(
      asApp(db, publicActor, (tx) =>
        tx.insert(contactMessages).values({
          name: "Visitor",
          email: "visitor@example.test",
          message: "Hello",
          orderId: s.orderA.id,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("can send a contact message", async () => {
    await asApp(db, publicActor, (tx) =>
      insertContactMessage(tx, {
        name: "Visitor",
        email: "visitor@example.test",
        message: "Hello",
      }),
    );
  });

  // Drizzle lists every column on insert, so the column grants always
  // reject it. Only the explicit-column helpers may insert.
  test("drizzle's own insert into contact_messages always fails for mm_app", async () => {
    await expectPgError(
      asApp(db, publicActor, (tx) =>
        tx.insert(contactMessages).values({
          name: "Visitor",
          email: "visitor@example.test",
          message: "Hello",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot create products", async () => {
    await expectPgError(
      asApp(db, publicActor, (tx) =>
        tx.insert(products).values({
          categoryId: s.category.id,
          slug: "public-made",
          name: "Public made",
          description: "",
          productType: "canvas",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });
});

describe("customers", () => {
  test("see only their own profile, addresses, designs, orders and items", async () => {
    const seen = await asApp(db, customerA(), async (tx) => ({
      customers: await tx.select({ id: customers.id }).from(customers),
      addresses: await tx.select({ id: addresses.id }).from(addresses),
      designs: await tx.select({ id: designs.id }).from(designs),
      orders: await tx.select({ id: orders.id }).from(orders),
      items: await tx
        .select({ id: orderItems.id, orderId: orderItems.orderId })
        .from(orderItems),
    }));
    expect(ids(seen.customers)).toEqual([s.customerA.id]);
    expect(ids(seen.addresses)).toEqual([s.addressA.id]);
    expect(ids(seen.designs)).toEqual([s.designA.id]);
    expect(ids(seen.orders)).toEqual([s.orderA.id]);
    expect(seen.items.map((item) => item.orderId)).toEqual([s.orderA.id]);
  });

  test.each([
    "accounts",
    "sessions",
    "verification_tokens",
    "admin_users",
    "payments",
    "webhook_events",
    "order_status_history",
    "order_notes",
    "contact_messages",
  ])("see no rows in %s", async (table) => {
    expect(await visibleCount(customerA(), table)).toBe(0);
  });

  test("cannot update another customer's address or design", async () => {
    const changed = await asApp(db, customerA(), async (tx) => ({
      address: await tx
        .update(addresses)
        .set({ city: "Elsewhere" })
        .where(eq(addresses.id, s.addressB.id))
        .returning({ id: addresses.id }),
      design: await tx
        .update(designs)
        .set({ editSettings: { zoom: 2 } })
        .where(eq(designs.id, s.designB.id))
        .returning({ id: designs.id }),
    }));
    expect(changed).toEqual({ address: [], design: [] });
  });

  test("can manage their own address", async () => {
    const changed = await asApp(db, customerA(), (tx) =>
      tx
        .update(addresses)
        .set({ city: "Newtown" })
        .where(eq(addresses.id, s.addressA.id))
        .returning({ id: addresses.id }),
    );
    expect(ids(changed)).toEqual([s.addressA.id]);
  });

  test("cannot create a design owned by another customer", async () => {
    await expectPgError(
      asApp(db, customerA(), (tx) =>
        tx.insert(designs).values({
          customerId: s.customerB.id,
          productSizeId: s.activeSize.id,
          originalFileKey: "designs/forged/original",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot create an order for another customer", async () => {
    await expectPgError(
      asApp(db, customerA(), (tx) =>
        tx.insert(orders).values({
          customerId: s.customerB.id,
          email: s.customerB.email,
          shippingAddress,
          ...totals,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot choose their own order number", async () => {
    await expectPgError(
      asApp(db, customerA(), (tx) =>
        tx.insert(orders).values({
          orderNumber: "MM-999999",
          customerId: s.customerA.id,
          email: s.customerA.email,
          shippingAddress,
          ...totals,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("can create their own pending order", async () => {
    const created = await asApp(db, customerA(), (tx) =>
      insertOrder(tx, {
        customerId: s.customerA.id,
        email: s.customerA.email,
        shippingAddress,
        ...totals,
      }),
    );
    expect(created.status).toBe("pending_payment");
    expect(created.orderNumber).toMatch(/^MM-\d{6,}$/);
    expect(created.createdAt).toBeInstanceOf(Date);
  });

  // Drizzle lists every column on insert, so the column grants always
  // reject it. Only insertOrder() may create orders.
  test("drizzle's own insert into orders always fails for mm_app", async () => {
    await expectPgError(
      asApp(db, customerA(), (tx) =>
        tx.insert(orders).values({
          customerId: s.customerA.id,
          email: s.customerA.email,
          shippingAddress,
          ...totals,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot open an order that is already paid", async () => {
    await expectPgError(
      asApp(db, customerA(), (tx) =>
        tx.insert(orders).values({
          customerId: s.customerA.id,
          email: s.customerA.email,
          shippingAddress,
          status: "paid",
          ...totals,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot change their own order status", async () => {
    const changed = await asApp(db, customerA(), (tx) =>
      tx
        .update(orders)
        .set({ status: "paid" })
        .where(eq(orders.id, s.orderA.id))
        .returning({ id: orders.id }),
    );
    expect(changed).toEqual([]);
  });

  test("can add items only to their own orders", async () => {
    await expectPgError(
      asApp(db, customerA(), (tx) =>
        tx.insert(orderItems).values({
          orderId: s.orderB.id,
          designId: s.designA.id,
          productName: "Sample canvas",
          sizeLabel: "12 x 16 in",
          unitPriceUsdCents: 4900,
          quantity: 1,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("with a guest order link token also see that guest order", async () => {
    const seen = await asApp(
      db,
      {
        kind: "customer",
        customerId: s.customerA.id,
        guestOrderTokenHash: s.guestOrderToken,
      },
      (tx) => tx.select({ id: orders.id }).from(orders),
    );
    expect(ids(seen)).toEqual(ids([s.orderA, s.guestOrder]));
  });
});

describe("guests", () => {
  test("see only designs of their own session", async () => {
    const seen = await asApp(db, guestA(), (tx) =>
      tx.select({ id: designs.id }).from(designs),
    );
    expect(ids(seen)).toEqual([s.guestDesignA.id]);
  });

  test("cannot update another session's design but can update their own", async () => {
    const changed = await asApp(db, guestA(), async (tx) => ({
      other: await tx
        .update(designs)
        .set({ editSettings: { zoom: 3 } })
        .where(eq(designs.id, s.guestDesignB.id))
        .returning({ id: designs.id }),
      own: await tx
        .update(designs)
        .set({ editSettings: { zoom: 3 } })
        .where(eq(designs.id, s.guestDesignA.id))
        .returning({ id: designs.id }),
    }));
    expect(changed).toEqual({ other: [], own: [{ id: s.guestDesignA.id }] });
  });

  test("cannot create a design for another session", async () => {
    await expectPgError(
      asApp(db, guestA(), (tx) =>
        tx.insert(designs).values({
          guestSessionId: s.guestSessionB,
          productSizeId: s.activeSize.id,
          originalFileKey: "designs/forged/original",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot claim a customer's design", async () => {
    await expectPgError(
      asApp(db, guestA(), (tx) =>
        tx.insert(designs).values({
          customerId: s.customerA.id,
          guestSessionId: s.guestSessionA,
          productSizeId: s.activeSize.id,
          originalFileKey: "designs/forged/original",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("with the matching order token see only that order and its items", async () => {
    const seen = await asApp(db, guestA(s.guestOrderToken), async (tx) => ({
      orders: await tx.select({ id: orders.id }).from(orders),
      items: await tx.select({ orderId: orderItems.orderId }).from(orderItems),
    }));
    expect(ids(seen.orders)).toEqual([s.guestOrder.id]);
    expect(seen.items).toEqual([{ orderId: s.guestOrder.id }]);
  });

  test.each([
    ["a wrong token", hashOf("wrong-token")],
    ["no token", undefined],
  ])("with %s see no orders", async (_label, token) => {
    const seen = await asApp(db, guestA(token), (tx) =>
      tx.select({ id: orders.id }).from(orders),
    );
    expect(seen).toEqual([]);
  });

  test("can open a pending order under their own order token", async () => {
    const token = hashOf("new-guest-order-token");
    const created = await asApp(db, guestA(token), (tx) =>
      insertOrder(tx, {
        guestLookupToken: token,
        email: "guest@example.test",
        shippingAddress,
        ...totals,
      }),
    );
    expect(created.status).toBe("pending_payment");
  });

  test("cannot create a customer's order", async () => {
    await expectPgError(
      asApp(db, guestA(), (tx) =>
        tx.insert(orders).values({
          customerId: s.customerA.id,
          email: s.customerA.email,
          shippingAddress,
          ...totals,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });
});

describe("staff", () => {
  test("can read every order, item, payment, product and customer", async () => {
    const seen = await asApp(db, staff(), async (tx) => ({
      orders: await tx.select({ id: orders.id }).from(orders),
      items: await tx.select({ id: orderItems.id }).from(orderItems),
      payments: await tx.select({ id: payments.id }).from(payments),
      products: await tx.select({ id: products.id }).from(products),
      customers: await tx.select({ id: customers.id }).from(customers),
    }));
    expect(seen.orders).toHaveLength(3);
    expect(seen.items).toHaveLength(3);
    expect(seen.payments).toHaveLength(1);
    expect(seen.products).toHaveLength(2);
    expect(seen.customers).toHaveLength(2);
  });

  test("can update an order's status and fulfilment details", async () => {
    const changed = await asApp(db, staff(), (tx) =>
      tx
        .update(orders)
        .set({
          status: "sent_to_canvaschamp",
          canvaschampRef: "CC-TEST-1",
          carrier: "Test Carrier",
          trackingNumber: "TRACK-TEST-1",
        })
        .where(eq(orders.id, s.orderA.id))
        .returning({ id: orders.id, status: orders.status }),
    );
    expect(changed).toEqual([
      { id: s.orderA.id, status: "sent_to_canvaschamp" },
    ]);
  });

  test("can update an order's status on its own", async () => {
    const changed = await asApp(db, staff(), (tx) =>
      tx
        .update(orders)
        .set({ status: "cancelled" })
        .where(eq(orders.id, s.orderA.id))
        .returning({ status: orders.status }),
    );
    expect(changed).toEqual([{ status: "cancelled" }]);
  });

  // Each change would satisfy every constraint, so only the grant can stop it.
  test.each([
    ["total_usd_cents", () => ({ totalUsdCents: s.orderA.totalUsdCents })],
    ["customer_id", () => ({ customerId: s.customerB.id })],
    ["email", () => ({ email: "changed@example.test" })],
  ] as const)("cannot write an order's %s", async (_column, change) => {
    await expectPgError(
      asApp(db, staff(), (tx) =>
        tx.update(orders).set(change()).where(eq(orders.id, s.orderA.id)),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot create or edit products", async () => {
    await expectPgError(
      asApp(db, staff(), (tx) =>
        tx.insert(products).values({
          categoryId: s.category.id,
          slug: "staff-made",
          name: "Staff made",
          description: "",
          productType: "canvas",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    const changed = await asApp(db, staff(), (tx) =>
      tx
        .update(productSizes)
        .set({ priceUsdCents: 1 })
        .where(eq(productSizes.id, s.activeSize.id))
        .returning({ id: productSizes.id }),
    );
    expect(changed).toEqual([]);
  });

  test("see only their own admin user row and cannot change roles", async () => {
    const seen = await asApp(db, staff(), (tx) =>
      tx.select({ id: adminUsers.id }).from(adminUsers),
    );
    expect(ids(seen)).toEqual([s.staff.id]);
    const changed = await asApp(db, staff(), (tx) =>
      tx
        .update(adminUsers)
        .set({ role: "admin" })
        .where(eq(adminUsers.id, s.staff.id))
        .returning({ id: adminUsers.id }),
    );
    expect(changed).toEqual([]);
    await expectPgError(
      asApp(db, staff(), (tx) =>
        tx
          .insert(adminUsers)
          .values({ email: "new@example.test", role: "admin" }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot record payments", async () => {
    await expectPgError(
      asApp(db, staff(), (tx) =>
        tx.insert(payments).values({
          orderId: s.orderB.id,
          provider: "razorpay",
          providerOrderId: "order_staff",
          amountUsdCents: 4900,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("write status history and notes only under their own id", async () => {
    await asApp(db, staff(), async (tx) => {
      await tx.insert(orderStatusHistory).values({
        orderId: s.orderA.id,
        fromStatus: "paid",
        toStatus: "sent_to_canvaschamp",
        actorType: "staff",
        changedByAdminId: s.staff.id,
      });
      await tx.insert(orderNotes).values({
        orderId: s.orderA.id,
        authorAdminId: s.staff.id,
        note: "Placed with CanvasChamp",
      });
    });
    await expectPgError(
      asApp(db, staff(), (tx) =>
        tx.insert(orderStatusHistory).values({
          orderId: s.orderA.id,
          toStatus: "shipped",
          actorType: "staff",
          changedByAdminId: s.otherStaff.id,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    await expectPgError(
      asApp(db, staff(), (tx) =>
        tx.insert(orderNotes).values({
          orderId: s.orderA.id,
          authorAdminId: s.otherStaff.id,
          note: "Forged author",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("can read contact messages and mark them replied", async () => {
    const changed = await asApp(db, staff(), (tx) =>
      tx
        .update(contactMessages)
        .set({ status: "replied" })
        .where(eq(contactMessages.id, s.contactMessage.id))
        .returning({ id: contactMessages.id }),
    );
    expect(ids(changed)).toEqual([s.contactMessage.id]);
  });

  test("cannot read Auth.js tables", async () => {
    expect(await visibleCount(staff(), "sessions")).toBe(0);
    expect(await visibleCount(staff(), "accounts")).toBe(0);
  });
});

describe("admins", () => {
  test("cannot read the two-factor secret", async () => {
    await expectPgError(
      asApp(db, admin(), (tx) =>
        tx
          .select({ secret: adminUsers.twoFactorSecretEncrypted })
          .from(adminUsers),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("can manage products and admin users", async () => {
    const result = await asApp(db, admin(), async (tx) => {
      await tx.insert(products).values({
        categoryId: s.category.id,
        slug: "admin-made",
        name: "Admin made",
        description: "",
        productType: "canvas",
      });
      const promoted = await tx
        .update(adminUsers)
        .set({ role: "admin" })
        .where(eq(adminUsers.id, s.staff.id))
        .returning({ id: adminUsers.id });
      const everyone = await tx.select({ id: adminUsers.id }).from(adminUsers);
      return { promoted, everyone };
    });
    expect(ids(result.promoted)).toEqual([s.staff.id]);
    expect(result.everyone).toHaveLength(3);
  });

  test("still cannot record payments", async () => {
    await expectPgError(
      asApp(db, admin(), (tx) =>
        tx.insert(payments).values({
          orderId: s.orderB.id,
          provider: "razorpay",
          providerOrderId: "order_admin",
          amountUsdCents: 4900,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });
});

describe("system jobs", () => {
  test("record a webhook event and mark it processed", async () => {
    const processed = await asApp(db, systemActor, async (tx) => {
      await tx.insert(webhookEvents).values({
        provider: "razorpay",
        providerEventId: "evt_system_1",
        payload: { event: "payment.captured" },
      });
      return tx
        .update(webhookEvents)
        .set({ processedAt: new Date() })
        .where(eq(webhookEvents.providerEventId, "evt_system_1"))
        .returning({ id: webhookEvents.id });
    });
    expect(processed).toHaveLength(1);
  });

  test("can read webhook metadata but never the payload", async () => {
    const seen = await asApp(db, systemActor, (tx) =>
      tx
        .select({
          id: webhookEvents.id,
          processedAt: webhookEvents.processedAt,
        })
        .from(webhookEvents),
    );
    expect(ids(seen)).toEqual([s.webhookEvent.id]);
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx.select({ payload: webhookEvents.payload }).from(webhookEvents),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot rewrite a webhook event", async () => {
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx
          .update(webhookEvents)
          .set({ providerEventId: "evt_rewritten" })
          .where(eq(webhookEvents.id, s.webhookEvent.id)),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot supply an order number or timestamps on insert", async () => {
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx.insert(orders).values({
          orderNumber: "MM-999999",
          customerId: s.customerA.id,
          email: s.customerA.email,
          shippingAddress,
          ...totals,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx.insert(orders).values({
          createdAt: new Date("2000-01-01T00:00:00Z"),
          customerId: s.customerA.id,
          email: s.customerA.email,
          shippingAddress,
          ...totals,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot read the two-factor secret either", async () => {
    // Column grants are per role, so the secret is unreadable by every
    // mm_app actor. Phase 6 must add a dedicated enrolment/verify path.
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx
          .select({ secret: adminUsers.twoFactorSecretEncrypted })
          .from(adminUsers),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("record payments and confirm orders", async () => {
    await asApp(db, systemActor, async (tx) => {
      await tx.insert(payments).values({
        orderId: s.orderB.id,
        provider: "razorpay",
        providerOrderId: "order_system",
        amountUsdCents: 4900,
      });
      const paid = await tx
        .update(orders)
        .set({ status: "paid" })
        .where(eq(orders.id, s.orderB.id))
        .returning({ id: orders.id });
      expect(paid).toHaveLength(1);
      await tx.insert(orderStatusHistory).values({
        orderId: s.orderB.id,
        fromStatus: "pending_payment",
        toStatus: "paid",
        actorType: "system",
      });
    });
  });

  test("cannot reassign an order to another customer", async () => {
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx
          .update(orders)
          .set({ customerId: s.customerA.id })
          .where(eq(orders.id, s.orderB.id)),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("cannot pose as staff in status history", async () => {
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx.insert(orderStatusHistory).values({
          orderId: s.orderB.id,
          toStatus: "paid",
          actorType: "staff",
          changedByAdminId: s.staff.id,
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("manage Auth.js sessions", async () => {
    const seen = await asApp(db, systemActor, async (tx) => {
      await tx.insert(sessions).values({
        sessionTokenHash: hashOf("system-session"),
        userId: s.customerA.id,
        expires: new Date(Date.now() + 60_000),
      });
      return tx.select({ id: sessions.id }).from(sessions);
    });
    expect(seen).toHaveLength(1);
  });

  test("cannot create products", async () => {
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx.insert(products).values({
          categoryId: s.category.id,
          slug: "job-made",
          name: "Job made",
          description: "",
          productType: "canvas",
        }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });
});

describe("destructive operations", () => {
  test.each([
    ["orders", () => orders],
    ["order_status_history", () => orderStatusHistory],
    ["webhook_events", () => webhookEvents],
    ["payments", () => payments],
  ] as const)("mm_app cannot delete from %s", async (_name, table) => {
    await expectPgError(
      asApp(db, systemActor, (tx) => tx.delete(table())),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("mm_app cannot rewrite status history", async () => {
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx.update(orderStatusHistory).set({ toStatus: "refunded" }),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("mm_app cannot truncate tables", async () => {
    await expectPgError(
      asApp(db, systemActor, (tx) =>
        tx.execute(sql`truncate table orders cascade`),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });
});

describe("Supabase API roles", () => {
  test.each(["anon", "authenticated"])(
    "%s cannot read orders",
    async (role) => {
      await expectPgError(
        db.transaction(async (tx) => {
          await tx.execute(sql.raw(`set local role ${role}`));
          await tx.select({ id: orders.id }).from(orders);
        }),
        SQLSTATE.insufficientPrivilege,
      );
    },
  );
});
