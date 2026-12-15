import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import {
  accounts,
  adminUsers,
  customers,
  designs,
  orderItems,
  orders,
  orderStatusHistory,
  payments,
  products,
  productSizes,
  sessions,
  webhookEvents,
} from "@/server/db/schema";

import { connectAsOwner, expectPgError, SQLSTATE } from "./db";
import {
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
  subtotalUsdCents: 1000,
  shippingUsdCents: 200,
  taxUsdCents: 100,
  totalUsdCents: 1300,
};

describe("unique constraints", () => {
  test("product slug is unique", async () => {
    await expectPgError(
      db.insert(products).values({
        categoryId: s.category.id,
        slug: s.activeProduct.slug,
        name: "Duplicate",
        description: "",
        productType: "canvas",
      }),
      SQLSTATE.uniqueViolation,
    );
  });

  test("a product cannot have two sizes with the same label", async () => {
    await expectPgError(
      db.insert(productSizes).values({
        productId: s.activeProduct.id,
        label: s.activeSize.label,
        widthIn: 1,
        heightIn: 1,
        priceUsdCents: 100,
      }),
      SQLSTATE.uniqueViolation,
    );
  });

  test("payments.provider_payment_id is unique", async () => {
    await expectPgError(
      db.insert(payments).values({
        orderId: s.orderB.id,
        provider: "razorpay",
        providerOrderId: "order_fixture_b",
        providerPaymentId: "pay_fixture_a",
        amountUsdCents: 4900,
      }),
      SQLSTATE.uniqueViolation,
    );
  });

  test("payments without a provider payment id yet may coexist", async () => {
    await db.insert(payments).values([
      {
        orderId: s.orderB.id,
        provider: "razorpay",
        providerOrderId: "order_pending_1",
        amountUsdCents: 4900,
      },
      {
        orderId: s.orderB.id,
        provider: "razorpay",
        providerOrderId: "order_pending_2",
        amountUsdCents: 4900,
      },
    ]);
  });

  test("webhook events are unique per provider and event id", async () => {
    await expectPgError(
      db.insert(webhookEvents).values({
        provider: "razorpay",
        providerEventId: "evt_fixture_1",
        payload: {},
      }),
      SQLSTATE.uniqueViolation,
    );
  });

  test("customer email is unique regardless of case", async () => {
    await expectPgError(
      db.insert(customers).values({ email: "CUSTOMER-A@example.test" }),
      SQLSTATE.uniqueViolation,
    );
  });

  test("admin user email is unique regardless of case", async () => {
    await expectPgError(
      db
        .insert(adminUsers)
        .values({ email: "Admin@Example.test", role: "staff" }),
      SQLSTATE.uniqueViolation,
    );
  });

  test("guest lookup token hashes are unique", async () => {
    await expectPgError(
      db.insert(orders).values({
        guestLookupToken: s.guestOrderToken,
        email: "guest@example.test",
        shippingAddress,
        ...totals,
      }),
      SQLSTATE.uniqueViolation,
    );
  });

  test("an OAuth account links to only one customer", async () => {
    const account = {
      type: "oauth",
      provider: "google",
      providerAccountId: "google-subject-1",
    };
    await db.insert(accounts).values({ ...account, userId: s.customerA.id });
    await expectPgError(
      db.insert(accounts).values({ ...account, userId: s.customerB.id }),
      SQLSTATE.uniqueViolation,
    );
  });
});

describe("money", () => {
  test("rejects negative prices", async () => {
    await expectPgError(
      db
        .update(productSizes)
        .set({ priceUsdCents: -1 })
        .where(eq(productSizes.id, s.activeSize.id)),
      SQLSTATE.checkViolation,
    );
  });

  test.each(["EUR", "usd"])("rejects currency %s", async (currency) => {
    await expectPgError(
      db
        .update(productSizes)
        .set({ currency })
        .where(eq(productSizes.id, s.activeSize.id)),
      SQLSTATE.checkViolation,
    );
  });

  test("defaults currency to USD", async () => {
    expect(s.activeSize.currency).toBe("USD");
    expect(s.orderA.currency).toBe("USD");
    expect(s.payment.currency).toBe("USD");
  });

  test("rejects an order whose total is not subtotal + shipping + tax", async () => {
    await expectPgError(
      db.insert(orders).values({
        customerId: s.customerA.id,
        email: s.customerA.email,
        shippingAddress,
        ...totals,
        totalUsdCents: 1299,
      }),
      SQLSTATE.checkViolation,
    );
  });

  test("rejects a negative tax amount", async () => {
    await expectPgError(
      db.insert(orders).values({
        customerId: s.customerA.id,
        email: s.customerA.email,
        shippingAddress,
        subtotalUsdCents: 1000,
        shippingUsdCents: 0,
        taxUsdCents: -100,
        totalUsdCents: 900,
      }),
      SQLSTATE.checkViolation,
    );
  });

  test("rejects a refund larger than the payment", async () => {
    await expectPgError(
      db
        .update(payments)
        .set({ refundAmountUsdCents: 4901 })
        .where(eq(payments.id, s.payment.id)),
      SQLSTATE.checkViolation,
    );
  });

  test("rejects an order item with zero quantity", async () => {
    await expectPgError(
      db.insert(orderItems).values({
        orderId: s.orderA.id,
        designId: s.designA.id,
        productName: "Sample",
        sizeLabel: "12 x 16 in",
        unitPriceUsdCents: 4900,
        quantity: 0,
      }),
      SQLSTATE.checkViolation,
    );
  });
});

describe("orders", () => {
  test("numbers orders MM-<sequence> in increasing order", async () => {
    const created = await db
      .insert(orders)
      .values([
        {
          customerId: s.customerA.id,
          email: s.customerA.email,
          shippingAddress,
          ...totals,
        },
        {
          customerId: s.customerA.id,
          email: s.customerA.email,
          shippingAddress,
          ...totals,
        },
      ])
      .returning({ orderNumber: orders.orderNumber });
    const numbers = created.map((o) => o.orderNumber);
    for (const value of numbers) {
      expect(value).toMatch(/^MM-\d{6,}$/);
    }
    const [firstNumber, secondNumber] = numbers.map((n) => Number(n.slice(3)));
    expect(firstNumber).toBeGreaterThanOrEqual(100001);
    expect(secondNumber).toBe((firstNumber ?? 0) + 1);
  });

  test("starts every order as pending_payment", () => {
    expect(s.orderA.status).toBe("pending_payment");
  });

  test("rejects an order with neither a customer nor a guest token", async () => {
    await expectPgError(
      db.insert(orders).values({
        email: "nobody@example.test",
        shippingAddress,
        ...totals,
      }),
      SQLSTATE.checkViolation,
    );
  });

  test("stores only hashed guest lookup tokens", async () => {
    await expectPgError(
      db.insert(orders).values({
        guestLookupToken: "raw-token-from-link",
        email: "guest@example.test",
        shippingAddress,
        ...totals,
      }),
      SQLSTATE.checkViolation,
    );
  });

  test("rejects an unknown status", async () => {
    await expectPgError(
      db.execute(
        sql`update orders set status = 'teleported' where id = ${s.orderA.id}`,
      ),
      SQLSTATE.invalidTextRepresentation,
    );
  });
});

describe("payments", () => {
  test("accept Razorpay only", async () => {
    await expectPgError(
      db.execute(sql`
        insert into payments (order_id, provider, provider_order_id, amount_usd_cents)
        values (${s.orderA.id}, 'paypal', 'order_paypal', 100)
      `),
      SQLSTATE.invalidTextRepresentation,
    );
  });
});

describe("designs", () => {
  test("require a customer or guest owner", async () => {
    await expectPgError(
      db.insert(designs).values({
        productSizeId: s.activeSize.id,
        originalFileKey: "designs/x/original",
      }),
      SQLSTATE.checkViolation,
    );
  });

  test("store only hashed guest session ids", async () => {
    await expectPgError(
      db.insert(designs).values({
        productSizeId: s.activeSize.id,
        guestSessionId: "raw-cookie-value",
        originalFileKey: "designs/x/original",
      }),
      SQLSTATE.checkViolation,
    );
  });

  test("accept an optional product template that must exist", async () => {
    const [withTemplate] = await db
      .insert(designs)
      .values({
        productSizeId: s.activeSize.id,
        productTemplateId: s.activeTemplate.id,
        guestSessionId: hashOf("template-owner"),
        originalFileKey: "designs/y/original",
      })
      .returning();
    expect(withTemplate?.productTemplateId).toBe(s.activeTemplate.id);
    expect(s.designA.productTemplateId).toBeNull();
    await expectPgError(
      db.insert(designs).values({
        productSizeId: s.activeSize.id,
        productTemplateId: "00000000-0000-4000-8000-000000000000",
        guestSessionId: hashOf("template-owner"),
        originalFileKey: "designs/z/original",
      }),
      SQLSTATE.foreignKeyViolation,
    );
  });
});

describe("status history", () => {
  test("system changes carry no admin user, staff changes must", async () => {
    await expectPgError(
      db.insert(orderStatusHistory).values({
        orderId: s.orderA.id,
        toStatus: "paid",
        actorType: "system",
        changedByAdminId: s.staff.id,
      }),
      SQLSTATE.checkViolation,
    );
    await expectPgError(
      db.insert(orderStatusHistory).values({
        orderId: s.orderA.id,
        toStatus: "paid",
        actorType: "staff",
      }),
      SQLSTATE.checkViolation,
    );
  });
});

describe("deletes", () => {
  test("a product with sizes cannot be deleted", async () => {
    await expectPgError(
      db.delete(products).where(eq(products.id, s.activeProduct.id)),
      SQLSTATE.foreignKeyViolation,
    );
  });

  test("a customer with orders cannot be deleted", async () => {
    await expectPgError(
      db.delete(customers).where(eq(customers.id, s.customerA.id)),
      SQLSTATE.foreignKeyViolation,
    );
  });

  test("deleting a customer removes their Auth.js sessions", async () => {
    const [loner] = await db
      .insert(customers)
      .values({ email: "loner@example.test" })
      .returning();
    if (!loner) {
      throw new Error("missing customer");
    }
    await db.insert(sessions).values({
      sessionTokenHash: hashOf("session"),
      userId: loner.id,
      expires: new Date(Date.now() + 60_000),
    });
    await db.delete(customers).where(eq(customers.id, loner.id));
    const remaining = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, loner.id));
    expect(remaining).toEqual([]);
  });

  test("sessions store only token hashes", async () => {
    await expectPgError(
      db.insert(sessions).values({
        sessionTokenHash: "raw-session-token",
        userId: s.customerA.id,
        expires: new Date(Date.now() + 60_000),
      }),
      SQLSTATE.checkViolation,
    );
  });
});
