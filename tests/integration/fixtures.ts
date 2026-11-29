import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";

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
  webhookEvents,
} from "@/server/db/schema";

import type { TestDb } from "./db";

export const ALL_TABLES = [
  "customers",
  "accounts",
  "sessions",
  "verification_tokens",
  "admin_users",
  "addresses",
  "products",
  "product_sizes",
  "product_templates",
  "designs",
  "orders",
  "order_items",
  "payments",
  "webhook_events",
  "order_status_history",
  "order_notes",
  "contact_messages",
] as const;

/** Synthetic SHA-256 hex digest, standing in for hashed cookie or link tokens. */
export function hashOf(label: string): string {
  return createHash("sha256").update(label).digest("hex");
}

export const shippingAddress = {
  name: "Test Customer",
  line1: "1 Test Street",
  city: "Testville",
  state: "NY",
  postalCode: "00000",
  country: "US",
} as const;

export async function resetData(db: TestDb): Promise<void> {
  await db.execute(
    sql.raw(`truncate table ${ALL_TABLES.join(", ")} restart identity cascade`),
  );
}

function first<T>(rows: T[]): T {
  const row = rows[0];
  if (!row) {
    throw new Error("fixture insert returned no row");
  }
  return row;
}

/** Inserts a two-customer, two-guest scenario as the owner (RLS bypassed). */
export async function seedScenario(db: TestDb) {
  const guestSessionA = hashOf("guest-session-a");
  const guestSessionB = hashOf("guest-session-b");
  const guestOrderToken = hashOf("guest-order-token");

  const [customerA, customerB] = await db
    .insert(customers)
    .values([
      { email: "customer-a@example.test", name: "Customer A" },
      { email: "customer-b@example.test", name: "Customer B" },
    ])
    .returning();
  if (!customerA || !customerB) {
    throw new Error("customer fixtures missing");
  }

  const [admin, staff, otherStaff] = await db
    .insert(adminUsers)
    .values([
      { email: "admin@example.test", role: "admin" },
      { email: "staff@example.test", role: "staff" },
      { email: "staff-two@example.test", role: "staff" },
    ])
    .returning();
  if (!admin || !staff || !otherStaff) {
    throw new Error("admin fixtures missing");
  }

  const [addressA, addressB] = await db
    .insert(addresses)
    .values([
      { customerId: customerA.id, ...addressFields() },
      { customerId: customerB.id, ...addressFields() },
    ])
    .returning();
  if (!addressA || !addressB) {
    throw new Error("address fixtures missing");
  }

  const [activeProduct, inactiveProduct] = await db
    .insert(products)
    .values([
      {
        slug: "sample-canvas",
        name: "Sample canvas",
        description: "Synthetic test product",
        productType: "canvas",
      },
      {
        slug: "hidden-acrylic",
        name: "Hidden acrylic",
        description: "Inactive synthetic product",
        productType: "acrylic",
        active: false,
      },
    ])
    .returning();
  if (!activeProduct || !inactiveProduct) {
    throw new Error("product fixtures missing");
  }

  const [activeSize, inactiveSize] = await db
    .insert(productSizes)
    .values([
      {
        productId: activeProduct.id,
        label: "12 x 16 in",
        widthIn: 12,
        heightIn: 16,
        priceUsdCents: 4900,
      },
      {
        productId: inactiveProduct.id,
        label: "8 x 8 in",
        widthIn: 8,
        heightIn: 8,
        priceUsdCents: 2900,
      },
    ])
    .returning();
  if (!activeSize || !inactiveSize) {
    throw new Error("size fixtures missing");
  }

  const [activeTemplate, inactiveTemplate] = await db
    .insert(productTemplates)
    .values([
      {
        productId: activeProduct.id,
        variantLabel: "Wall canvas",
        templateImageKey: "templates/sample-canvas.png",
        printArea: { x: 0, y: 0, width: 1200, height: 1600 },
      },
      {
        productId: inactiveProduct.id,
        variantLabel: "Standard",
        templateImageKey: "templates/hidden-acrylic.png",
        printArea: { x: 0, y: 0, width: 800, height: 800 },
      },
    ])
    .returning();
  if (!activeTemplate || !inactiveTemplate) {
    throw new Error("template fixtures missing");
  }

  const designFields = {
    productSizeId: activeSize.id,
    originalFileKey: "designs/fixture/original",
    editSettings: { zoom: 1 },
  };
  const [designA, designB, guestDesignA, guestDesignB] = await db
    .insert(designs)
    .values([
      { ...designFields, customerId: customerA.id },
      { ...designFields, customerId: customerB.id },
      { ...designFields, guestSessionId: guestSessionA },
      { ...designFields, guestSessionId: guestSessionB },
    ])
    .returning();
  if (!designA || !designB || !guestDesignA || !guestDesignB) {
    throw new Error("design fixtures missing");
  }

  const totals = {
    subtotalUsdCents: 4900,
    shippingUsdCents: 0,
    taxUsdCents: 0,
    totalUsdCents: 4900,
  };
  const [orderA, orderB, guestOrder] = await db
    .insert(orders)
    .values([
      {
        customerId: customerA.id,
        email: customerA.email,
        shippingAddress,
        ...totals,
      },
      {
        customerId: customerB.id,
        email: customerB.email,
        shippingAddress,
        ...totals,
      },
      {
        guestLookupToken: guestOrderToken,
        email: "guest@example.test",
        shippingAddress,
        ...totals,
      },
    ])
    .returning();
  if (!orderA || !orderB || !guestOrder) {
    throw new Error("order fixtures missing");
  }

  const itemFields = {
    productName: activeProduct.name,
    sizeLabel: activeSize.label,
    unitPriceUsdCents: 4900,
    quantity: 1,
  };
  await db.insert(orderItems).values([
    { ...itemFields, orderId: orderA.id, designId: designA.id },
    { ...itemFields, orderId: orderB.id, designId: designB.id },
    { ...itemFields, orderId: guestOrder.id, designId: guestDesignA.id },
  ]);

  const payment = first(
    await db
      .insert(payments)
      .values({
        orderId: orderA.id,
        provider: "razorpay",
        providerOrderId: "order_fixture_a",
        providerPaymentId: "pay_fixture_a",
        amountUsdCents: 4900,
      })
      .returning(),
  );

  const webhookEvent = first(
    await db
      .insert(webhookEvents)
      .values({
        provider: "razorpay",
        providerEventId: "evt_fixture_1",
        payload: { event: "payment.captured" },
      })
      .returning(),
  );

  await db.insert(orderStatusHistory).values({
    orderId: orderA.id,
    fromStatus: null,
    toStatus: "pending_payment",
    actorType: "system",
  });
  await db.insert(orderNotes).values({
    orderId: orderA.id,
    authorAdminId: staff.id,
    note: "Synthetic fulfilment note",
  });
  const contactMessage = first(
    await db
      .insert(contactMessages)
      .values({
        name: "Test Visitor",
        email: "visitor@example.test",
        message: "Synthetic question",
      })
      .returning(),
  );

  return {
    customerA,
    customerB,
    admin,
    staff,
    otherStaff,
    addressA,
    addressB,
    activeProduct,
    inactiveProduct,
    activeSize,
    inactiveSize,
    activeTemplate,
    inactiveTemplate,
    designA,
    designB,
    guestDesignA,
    guestDesignB,
    orderA,
    orderB,
    guestOrder,
    payment,
    webhookEvent,
    contactMessage,
    guestSessionA,
    guestSessionB,
    guestOrderToken,
  };
}

export type Scenario = Awaited<ReturnType<typeof seedScenario>>;

function addressFields() {
  return {
    name: "Test Customer",
    line1: "1 Test Street",
    city: "Testville",
    state: "NY",
    postalCode: "00000",
  };
}
