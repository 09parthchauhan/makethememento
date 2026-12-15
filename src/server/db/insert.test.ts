import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, test } from "vitest";

import {
  insertAdminAuditEntry,
  insertContactMessage,
  insertOrder,
  InvalidAuditEntryError,
} from "./insert";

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

describe("insertAdminAuditEntry", () => {
  const entry = {
    adminUserId: "6f1c1f9e-3c4b-4e7a-9a43-0b6f2f3f6d11",
    actorRole: "staff" as const,
    action: "size.update",
    entityType: "product_size",
    entityId: "0b6f2f3f-6d11-4e7a-9a43-6f1c1f9e3c4b",
    changes: { priceUsdCents: { from: 4900, to: 5900 } },
  };

  test("inserts only the granted columns and never reads the row back", async () => {
    const { tx, executed } = capturingTx([]);
    const created = await insertAdminAuditEntry(tx, entry);
    // Staff have no SELECT policy on the log, so RETURNING would fail for them.
    expect(created).toBeUndefined();
    const [query] = executed;
    if (!query) {
      throw new Error("no query");
    }
    const built = dialect.sqlToQuery(query);
    expect(built.sql).toContain(
      '("admin_user_id", "actor_role", "action", "entity_type", "entity_id", "changes")',
    );
    expect(built.sql).not.toContain("returning");
    expect(built.sql).not.toContain('"id"');
    expect(built.sql).not.toContain("created_at");
    expect(built.params).toEqual([
      entry.adminUserId,
      "staff",
      "size.update",
      "product_size",
      entry.entityId,
      JSON.stringify(entry.changes),
    ]);
  });

  test("stores a null entity id when the entry has none", async () => {
    const { tx, executed } = capturingTx([]);
    await insertAdminAuditEntry(tx, {
      ...entry,
      entityId: undefined,
      changes: {},
    });
    const [query] = executed;
    expect(query && dialect.sqlToQuery(query).params[4]).toBeNull();
  });

  test.each([
    ["a malformed admin user id", { adminUserId: "not-a-uuid" }],
    ["an unknown role", { actorRole: "system" }],
    ["an action without an entity prefix", { action: "update" }],
    ["an action with capitals", { action: "Size.update" }],
    ["an entity type with a dot", { entityType: "product.size" }],
    ["a malformed entity id", { entityId: "42" }],
    ["changes that are not an object", { changes: ["priceUsdCents"] }],
  ])("rejects %s before touching the database", async (_label, override) => {
    const { tx, executed } = capturingTx([]);
    const input = { ...entry, ...override } as unknown as Parameters<
      typeof insertAdminAuditEntry
    >[1];
    await expect(insertAdminAuditEntry(tx, input)).rejects.toThrow(
      InvalidAuditEntryError,
    );
    expect(executed).toEqual([]);
  });

  test("never repeats the input in its error", async () => {
    const { tx } = capturingTx([]);
    const error = await insertAdminAuditEntry(tx, {
      ...entry,
      action: "secret-value",
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InvalidAuditEntryError);
    expect(String(error)).not.toContain("secret-value");
  });
});
