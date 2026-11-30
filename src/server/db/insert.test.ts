import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, test } from "vitest";

import { insertContactMessage, insertOrder } from "./insert";

const dialect = new PgDialect();

function capturingTx(rows: Record<string, unknown>[]) {
  const executed: Parameters<PgDialect["sqlToQuery"]>[0][] = [];
  const tx = {
    execute: async (query: Parameters<PgDialect["sqlToQuery"]>[0]) => {
      executed.push(query);
      return rows;
    },
  };
  return { tx, executed };
}

const orderRow = {
  id: "6f1c1f9e-3c4b-4e7a-9a43-0b6f2f3f6d11",
  order_number: "MM-100001",
  status: "pending_payment",
  created_at: new Date("2026-01-01T00:00:00Z"),
  updated_at: new Date("2026-01-01T00:00:00Z"),
};

describe("insertOrder", () => {
  test("inserts only caller-controlled columns and parses the generated row", async () => {
    const { tx, executed } = capturingTx([orderRow]);
    const created = await insertOrder(tx, {
      customerId: orderRow.id,
      email: "customer@example.test",
      shippingAddress: { line1: "1 Test Street" },
      subtotalUsdCents: 4900,
      shippingUsdCents: 0,
      taxUsdCents: 0,
      totalUsdCents: 4900,
    });

    expect(created).toEqual({
      id: orderRow.id,
      orderNumber: "MM-100001",
      status: "pending_payment",
      createdAt: orderRow.created_at,
      updatedAt: orderRow.updated_at,
    });

    const [query] = executed;
    expect(query).toBeDefined();
    if (!query) {
      throw new Error("no query");
    }
    const built = dialect.sqlToQuery(query);
    const [insertPart] = built.sql.split("returning");
    expect(insertPart).toContain(
      '("customer_id", "guest_lookup_token", "email", "shipping_address", "subtotal_usd_cents", "shipping_usd_cents", "tax_usd_cents", "total_usd_cents")',
    );
    expect(insertPart).not.toContain("order_number");
    expect(insertPart).not.toContain("created_at");
    expect(insertPart).not.toContain("updated_at");
    expect(built.sql).not.toContain(orderRow.id);
  });

  test("stores the guest lookup token instead of a customer id for guests", async () => {
    const { tx, executed } = capturingTx([orderRow]);
    const token = "a".repeat(64);
    await insertOrder(tx, {
      guestLookupToken: token,
      email: "guest@example.test",
      shippingAddress: { line1: "1 Test Street" },
      subtotalUsdCents: 100,
      shippingUsdCents: 0,
      taxUsdCents: 0,
      totalUsdCents: 100,
    });
    const [query] = executed;
    expect(query && dialect.sqlToQuery(query).params).toContain(token);
  });

  test("rejects a malformed database row instead of returning it", async () => {
    const { tx } = capturingTx([{ id: "not-a-uuid" }]);
    await expect(
      insertOrder(tx, {
        customerId: orderRow.id,
        email: "customer@example.test",
        shippingAddress: {},
        subtotalUsdCents: 1,
        shippingUsdCents: 0,
        taxUsdCents: 0,
        totalUsdCents: 1,
      }),
    ).rejects.toThrow();
  });
});

describe("insertContactMessage", () => {
  test("inserts only name, email and message, and never reads the row back", async () => {
    const { tx, executed } = capturingTx([]);
    const created = await insertContactMessage(tx, {
      name: "Visitor",
      email: "visitor@example.test",
      message: "Hello",
    });
    // Senders have no SELECT policy on contact_messages, so RETURNING would
    // break the insert for them.
    expect(created).toBeUndefined();
    const [query] = executed;
    if (!query) {
      throw new Error("no query");
    }
    const built = dialect.sqlToQuery(query);
    expect(built.sql).not.toContain("returning");
    expect(built.sql).toContain('("name", "email", "message")');
    expect(built.sql).not.toContain("order_id");
  });
});
