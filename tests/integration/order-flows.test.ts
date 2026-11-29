import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import {
  orderItems,
  orderNotes,
  orders,
  orderStatusHistory,
  payments,
  webhookEvents,
} from "@/server/db/schema";

import { asApp, connectAsOwner, type TestTx } from "./db";
import {
  hashOf,
  resetData,
  seedScenario,
  shippingAddress,
  type Scenario,
} from "./fixtures";

// Walks the database steps the Phase 4 checkout, webhook and Phase 5
// fulfilment services will need, so grant changes cannot silently break them.

const { db, close } = connectAsOwner();
afterAll(close);

let s: Scenario;
beforeEach(async () => {
  await resetData(db);
  s = await seedScenario(db);
});

const systemActor: DbActor = { kind: "system" };

// Production code runs each actor in its own transaction; switching settings
// inside one rolled-back transaction keeps the walkthrough self-contained.
async function actAs(tx: TestTx, actor: DbActor) {
  await tx.execute(actorSettingsQuery(actor));
}

function single<T>(rows: T[]): T {
  expect(rows).toHaveLength(1);
  const [row] = rows;
  if (!row) {
    throw new Error("expected one row");
  }
  return row;
}

const totals = {
  subtotalUsdCents: 9800,
  shippingUsdCents: 0,
  taxUsdCents: 0,
  totalUsdCents: 9800,
};

describe("checkout", () => {
  test("a customer opens a pending order with items, then the system records the Razorpay order", async () => {
    await asApp(
      db,
      { kind: "customer", customerId: s.customerA.id },
      async (tx) => {
        const order = single(
          await tx
            .insert(orders)
            .values({
              customerId: s.customerA.id,
              email: s.customerA.email,
              shippingAddress,
              ...totals,
            })
            .returning({ id: orders.id, orderNumber: orders.orderNumber }),
        );
        expect(order.orderNumber).toMatch(/^MM-\d{6,}$/);
        await tx.insert(orderItems).values({
          orderId: order.id,
          designId: s.designA.id,
          productName: s.activeProduct.name,
          sizeLabel: s.activeSize.label,
          unitPriceUsdCents: 4900,
          quantity: 2,
        });

        await actAs(tx, systemActor);
        await tx.insert(payments).values({
          orderId: order.id,
          provider: "razorpay",
          providerOrderId: "order_checkout_a",
          amountUsdCents: totals.totalUsdCents,
        });
      },
    );
  });

  test("a guest opens a pending order under its order token and can read it back", async () => {
    const token = hashOf("checkout-guest-token");
    const seen = await asApp(
      db,
      {
        kind: "guest",
        guestSessionHash: s.guestSessionA,
        guestOrderTokenHash: token,
      },
      async (tx) => {
        const order = single(
          await tx
            .insert(orders)
            .values({
              guestLookupToken: token,
              email: "guest@example.test",
              shippingAddress,
              ...totals,
            })
            .returning({ id: orders.id }),
        );
        await tx.insert(orderItems).values({
          orderId: order.id,
          designId: s.guestDesignA.id,
          productName: s.activeProduct.name,
          sizeLabel: s.activeSize.label,
          unitPriceUsdCents: 4900,
          quantity: 2,
        });
        return tx
          .select({ id: orders.id, status: orders.status })
          .from(orders)
          .where(eq(orders.id, order.id));
      },
    );
    expect(seen).toEqual([
      { id: expect.any(String), status: "pending_payment" },
    ]);
  });
});

describe("Razorpay webhook", () => {
  test("records the event once, captures the payment and marks the order paid", async () => {
    await db.insert(payments).values({
      orderId: s.orderB.id,
      provider: "razorpay",
      providerOrderId: "order_webhook_b",
      amountUsdCents: s.orderB.totalUsdCents,
    });

    const outcome = await asApp(db, systemActor, async (tx) => {
      const recordEvent = () =>
        tx
          .insert(webhookEvents)
          .values({
            provider: "razorpay",
            providerEventId: "evt_webhook_b",
            payload: { event: "payment.captured" },
          })
          .onConflictDoNothing({
            target: [webhookEvents.provider, webhookEvents.providerEventId],
          })
          .returning({ id: webhookEvents.id });
      const event = single(await recordEvent());
      const replay = await recordEvent();

      const payment = single(
        await tx
          .select({
            id: payments.id,
            orderId: payments.orderId,
            amountUsdCents: payments.amountUsdCents,
          })
          .from(payments)
          .where(eq(payments.providerOrderId, "order_webhook_b")),
      );
      const order = single(
        await tx
          .select({
            totalUsdCents: orders.totalUsdCents,
            currency: orders.currency,
          })
          .from(orders)
          .where(eq(orders.id, payment.orderId)),
      );
      expect(order).toEqual({
        totalUsdCents: payment.amountUsdCents,
        currency: "USD",
      });

      await tx
        .update(payments)
        .set({ status: "captured", providerPaymentId: "pay_webhook_b" })
        .where(eq(payments.id, payment.id));
      const paid = await tx
        .update(orders)
        .set({ status: "paid" })
        .where(
          and(
            eq(orders.id, payment.orderId),
            eq(orders.status, "pending_payment"),
          ),
        )
        .returning({ status: orders.status });
      await tx.insert(orderStatusHistory).values({
        orderId: payment.orderId,
        fromStatus: "pending_payment",
        toStatus: "paid",
        actorType: "system",
      });
      const processed = await tx
        .update(webhookEvents)
        .set({ processedAt: new Date() })
        .where(eq(webhookEvents.id, event.id))
        .returning({ id: webhookEvents.id });
      return { replay, paid, processed };
    });

    expect(outcome.replay).toEqual([]);
    expect(outcome.paid).toEqual([{ status: "paid" }]);
    expect(outcome.processed).toHaveLength(1);
  });

  test("records a refund on the payment and the order status", async () => {
    await asApp(db, systemActor, async (tx) => {
      await tx
        .update(payments)
        .set({
          status: "refunded",
          refundAmountUsdCents: s.payment.amountUsdCents,
          refundedAt: new Date(),
        })
        .where(eq(payments.id, s.payment.id));
      const refunded = await tx
        .update(orders)
        .set({ status: "refunded" })
        .where(eq(orders.id, s.orderA.id))
        .returning({ status: orders.status });
      expect(refunded).toEqual([{ status: "refunded" }]);
    });
  });
});

describe("fulfilment", () => {
  test("staff place the order with CanvasChamp, then ship it, with history and notes", async () => {
    const shipped = await asApp(
      db,
      { kind: "staff", adminUserId: s.staff.id },
      async (tx) => {
        await tx
          .update(orders)
          .set({ status: "sent_to_canvaschamp", canvaschampRef: "CC-FLOW-1" })
          .where(eq(orders.id, s.orderA.id));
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
          statusAfter: "sent_to_canvaschamp",
        });
        return tx
          .update(orders)
          .set({
            status: "shipped",
            carrier: "Test Carrier",
            trackingNumber: "TRACK-FLOW-1",
          })
          .where(eq(orders.id, s.orderA.id))
          .returning({ status: orders.status });
      },
    );
    expect(shipped).toEqual([{ status: "shipped" }]);
  });
});
