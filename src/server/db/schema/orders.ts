import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgSequence,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { adminUsers, customers } from "./auth";
import {
  createdAt,
  currency,
  id,
  nonNegative,
  sha256Hex,
  updatedAt,
  usdOnly,
} from "./columns";
import { designs } from "./designs";
import {
  actorIs,
  currentAdminUserId,
  currentCustomerId,
  currentGuestTokenHash,
  mmApp,
} from "./rls";

export const orderStatus = pgEnum("order_status", [
  "pending_payment",
  "paid",
  "sent_to_canvaschamp",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
]);

export const paymentProvider = pgEnum("payment_provider", ["razorpay"]);

export const paymentStatus = pgEnum("payment_status", [
  "created",
  "authorized",
  "captured",
  "failed",
  "refunded",
]);

export const statusActor = pgEnum("status_actor", ["system", "staff", "admin"]);

export const orderNumberSeq = pgSequence("order_number_seq", {
  startWith: 100001,
});

export const orders = pgTable(
  "orders",
  {
    id: id(),
    orderNumber: text("order_number")
      .notNull()
      .unique()
      .default(sql`('MM-' || nextval('order_number_seq'))`),
    // SHA-256 hex of the random token in the guest's order link.
    guestLookupToken: text("guest_lookup_token").unique(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "restrict",
    }),
    email: text("email").notNull(),
    shippingAddress: jsonb("shipping_address").notNull(),
    status: orderStatus("status").notNull().default("pending_payment"),
    subtotalUsdCents: integer("subtotal_usd_cents").notNull(),
    shippingUsdCents: integer("shipping_usd_cents").notNull(),
    taxUsdCents: integer("tax_usd_cents").notNull(),
    totalUsdCents: integer("total_usd_cents").notNull(),
    currency: currency(),
    canvaschampRef: text("canvaschamp_ref"),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => {
    const owned = sql`(${actorIs("customer")} and ${t.customerId} = ${currentCustomerId})
      or (${actorIs("customer", "guest")} and ${t.customerId} is null
        and ${t.guestLookupToken} = ${currentGuestTokenHash})`;
    return [
      check(
        "orders_order_number_check",
        sql`${t.orderNumber} ~ '^MM-[0-9]{6,}$'`,
      ),
      check(
        "orders_owner_check",
        sql`${t.customerId} is not null or ${t.guestLookupToken} is not null`,
      ),
      check(
        "orders_guest_lookup_token_hash_check",
        sha256Hex(t.guestLookupToken),
      ),
      nonNegative("orders_subtotal_check", t.subtotalUsdCents),
      nonNegative("orders_shipping_check", t.shippingUsdCents),
      nonNegative("orders_tax_check", t.taxUsdCents),
      check(
        "orders_total_check",
        sql`${t.totalUsdCents} = ${t.subtotalUsdCents} + ${t.shippingUsdCents} + ${t.taxUsdCents}`,
      ),
      usdOnly("orders_currency_check", t.currency),
      index("orders_customer_id_idx").on(t.customerId),
      index("orders_status_created_at_idx").on(t.status, t.createdAt),
      index("orders_email_lower_idx").on(sql`lower(${t.email})`),
      pgPolicy("orders_owner_select", {
        for: "select",
        to: mmApp,
        using: owned,
      }),
      // Customers and guests may only open new unpaid orders. Payment status
      // changes come from the verified webhook running as the system actor.
      pgPolicy("orders_owner_insert", {
        for: "insert",
        to: mmApp,
        withCheck: sql`(${owned}) and ${t.status} = 'pending_payment'`,
      }),
      pgPolicy("orders_staff_select", {
        for: "select",
        to: mmApp,
        using: actorIs("staff", "admin"),
      }),
      pgPolicy("orders_staff_update", {
        for: "update",
        to: mmApp,
        using: actorIs("staff", "admin"),
        withCheck: actorIs("staff", "admin"),
      }),
      pgPolicy("orders_system_all", {
        for: "all",
        to: mmApp,
        using: actorIs("system"),
        withCheck: actorIs("system"),
      }),
    ];
  },
);

export const orderItems = pgTable(
  "order_items",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    designId: uuid("design_id")
      .notNull()
      .references(() => designs.id, { onDelete: "restrict" }),
    productName: text("product_name").notNull(),
    sizeLabel: text("size_label").notNull(),
    unitPriceUsdCents: integer("unit_price_usd_cents").notNull(),
    quantity: integer("quantity").notNull(),
    currency: currency(),
    createdAt: createdAt(),
  },
  (t) => [
    nonNegative("order_items_unit_price_check", t.unitPriceUsdCents),
    check("order_items_quantity_check", sql`${t.quantity} > 0`),
    usdOnly("order_items_currency_check", t.currency),
    index("order_items_order_id_idx").on(t.orderId),
    index("order_items_design_id_idx").on(t.designId),
    // Items are visible exactly when their order is, because the subquery is
    // itself filtered by the orders policies.
    pgPolicy("order_items_select", {
      for: "select",
      to: mmApp,
      using: sql`exists (select 1 from ${orders} where ${orders.id} = ${t.orderId})`,
    }),
    pgPolicy("order_items_owner_insert", {
      for: "insert",
      to: mmApp,
      withCheck: sql`${actorIs("customer", "guest")}
        and exists (select 1 from ${orders}
          where ${orders.id} = ${t.orderId} and ${orders.status} = 'pending_payment')
        and exists (select 1 from ${designs} where ${designs.id} = ${t.designId})`,
    }),
    pgPolicy("order_items_system_insert", {
      for: "insert",
      to: mmApp,
      withCheck: actorIs("system"),
    }),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    provider: paymentProvider("provider").notNull(),
    providerOrderId: text("provider_order_id").notNull(),
    providerPaymentId: text("provider_payment_id").unique(),
    status: paymentStatus("status").notNull().default("created"),
    amountUsdCents: integer("amount_usd_cents").notNull(),
    currency: currency(),
    refundAmountUsdCents: integer("refund_amount_usd_cents"),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    nonNegative("payments_amount_check", t.amountUsdCents),
    check(
      "payments_refund_check",
      sql`${t.refundAmountUsdCents} >= 0 and ${t.refundAmountUsdCents} <= ${t.amountUsdCents}`,
    ),
    usdOnly("payments_currency_check", t.currency),
    index("payments_order_id_idx").on(t.orderId),
    index("payments_provider_order_id_idx").on(t.providerOrderId),
    pgPolicy("payments_staff_select", {
      for: "select",
      to: mmApp,
      using: actorIs("staff", "admin"),
    }),
    pgPolicy("payments_system_all", {
      for: "all",
      to: mmApp,
      using: actorIs("system"),
      withCheck: actorIs("system"),
    }),
  ],
);

/**
 * Verified provider webhooks, kept for replay and debugging. The application
 * role cannot read `payload` or change anything except `processed_at`.
 */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: id(),
    provider: paymentProvider("provider").notNull(),
    providerEventId: text("provider_event_id").notNull(),
    payload: jsonb("payload").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("webhook_events_provider_event_key").on(
      t.provider,
      t.providerEventId,
    ),
    // Supports purging events after 90 days.
    index("webhook_events_received_at_idx").on(t.receivedAt),
    pgPolicy("webhook_events_system_all", {
      for: "all",
      to: mmApp,
      using: actorIs("system"),
      withCheck: actorIs("system"),
    }),
  ],
);

export const orderStatusHistory = pgTable(
  "order_status_history",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    fromStatus: orderStatus("from_status"),
    toStatus: orderStatus("to_status").notNull(),
    actorType: statusActor("actor_type").notNull(),
    changedByAdminId: uuid("changed_by_admin_id").references(
      () => adminUsers.id,
      {
        onDelete: "restrict",
      },
    ),
    changedAt: timestamp("changed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "order_status_history_actor_check",
      sql`(${t.actorType} = 'system' and ${t.changedByAdminId} is null)
        or (${t.actorType} <> 'system' and ${t.changedByAdminId} is not null)`,
    ),
    index("order_status_history_order_id_idx").on(t.orderId),
    pgPolicy("order_status_history_select", {
      for: "select",
      to: mmApp,
      using: actorIs("staff", "admin", "system"),
    }),
    pgPolicy("order_status_history_staff_insert", {
      for: "insert",
      to: mmApp,
      withCheck: sql`${t.changedByAdminId} = ${currentAdminUserId}
        and ((${actorIs("staff")} and ${t.actorType} = 'staff')
          or (${actorIs("admin")} and ${t.actorType} = 'admin'))`,
    }),
    pgPolicy("order_status_history_system_insert", {
      for: "insert",
      to: mmApp,
      withCheck: sql`${actorIs("system")} and ${t.actorType} = 'system'`,
    }),
  ],
);

export const orderNotes = pgTable(
  "order_notes",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    authorAdminId: uuid("author_admin_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "restrict" }),
    note: text("note").notNull(),
    statusAfter: orderStatus("status_after"),
    createdAt: createdAt(),
  },
  (t) => [
    index("order_notes_order_id_idx").on(t.orderId),
    pgPolicy("order_notes_select", {
      for: "select",
      to: mmApp,
      using: actorIs("staff", "admin", "system"),
    }),
    pgPolicy("order_notes_staff_insert", {
      for: "insert",
      to: mmApp,
      withCheck: sql`${actorIs("staff", "admin")} and ${t.authorAdminId} = ${currentAdminUserId}`,
    }),
    pgPolicy("order_notes_system_insert", {
      for: "insert",
      to: mmApp,
      withCheck: actorIs("system"),
    }),
  ],
);
