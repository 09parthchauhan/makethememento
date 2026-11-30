import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { orderStatus } from "./schema";

/**
 * Explicit-column inserts for tables whose column-level grants exclude
 * default-only or sensitive columns. Drizzle's own insert builder lists
 * every column (omitted ones as `default`), which those grants always
 * reject, so these helpers are the only way the application inserts into
 * orders and contact_messages.
 */

/** Minimal transaction surface the helpers need (drizzle transactions fit). */
export type SqlExecutor = { execute(query: SQL): Promise<unknown> };

export type InsertOrderInput = {
  customerId?: string;
  guestLookupToken?: string;
  email: string;
  /** Validated upstream by the checkout validator; stored as jsonb. */
  shippingAddress: unknown;
  subtotalUsdCents: number;
  shippingUsdCents: number;
  taxUsdCents: number;
  totalUsdCents: number;
};

export type InsertedOrder = {
  id: string;
  orderNumber: string;
  status: (typeof orderStatus.enumValues)[number];
  createdAt: Date;
  updatedAt: Date;
};

const insertedOrderRow = z.object({
  id: z.uuid(),
  order_number: z.string(),
  status: z.enum(orderStatus.enumValues),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

/**
 * Creates a pending_payment order. order_number, status, currency and the
 * timestamps always come from their database defaults; the column grants
 * make caller-supplied values impossible.
 */
export async function insertOrder(
  tx: SqlExecutor,
  input: InsertOrderInput,
): Promise<InsertedOrder> {
  const rows = z
    .array(insertedOrderRow)
    .length(1)
    .parse(
      await tx.execute(sql`
        insert into "orders" ("customer_id", "guest_lookup_token", "email", "shipping_address", "subtotal_usd_cents", "shipping_usd_cents", "tax_usd_cents", "total_usd_cents")
        values (${input.customerId ?? null}, ${input.guestLookupToken ?? null}, ${input.email}, ${JSON.stringify(input.shippingAddress)}::jsonb, ${input.subtotalUsdCents}, ${input.shippingUsdCents}, ${input.taxUsdCents}, ${input.totalUsdCents})
        returning "id", "order_number", "status", "created_at", "updated_at"
      `),
    );
  const [row] = rows;
  if (!row) {
    throw new Error("Order insert returned no row.");
  }
  return {
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type InsertContactMessageInput = {
  name: string;
  email: string;
  message: string;
};

/**
 * Records a contact message and returns nothing. There is deliberately no
 * orderId parameter (the column grant keeps order links out of public
 * messages) and no RETURNING clause: senders may not read messages back.
 */
export async function insertContactMessage(
  tx: SqlExecutor,
  input: InsertContactMessageInput,
): Promise<void> {
  await tx.execute(sql`
    insert into "contact_messages" ("name", "email", "message")
    values (${input.name}, ${input.email}, ${input.message})
  `);
}
