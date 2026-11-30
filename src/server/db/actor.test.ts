import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, test } from "vitest";

import {
  actorSettings,
  actorSettingsQuery,
  InvalidDbActorError,
  withActor,
  type DbActor,
} from "./actor";

const customerId = "6f1c1f9e-3c4b-4e7a-9a43-0b6f2f3f6d11";
const adminUserId = "0d6a3a52-9e0e-4d55-8f47-0b9a4a4c1e22";
const guestHash = "a".repeat(64);
const tokenHash = "b".repeat(64);
const dialect = new PgDialect();

describe("actorSettings", () => {
  test("clears every setting for an anonymous public actor", () => {
    expect(actorSettings({ kind: "public" })).toEqual({
      "app.actor": "public",
      "app.customer_id": "",
      "app.guest_session_id": "",
      "app.guest_token_hash": "",
      "app.admin_user_id": "",
    });
  });

  test("maps a customer with guest and order-token hashes", () => {
    expect(
      actorSettings({
        kind: "customer",
        customerId,
        guestSessionHash: guestHash,
        guestOrderTokenHash: tokenHash,
      }),
    ).toEqual({
      "app.actor": "customer",
      "app.customer_id": customerId,
      "app.guest_session_id": guestHash,
      "app.guest_token_hash": tokenHash,
      "app.admin_user_id": "",
    });
  });

  test("maps staff to its admin user id only", () => {
    expect(actorSettings({ kind: "staff", adminUserId })).toEqual({
      "app.actor": "staff",
      "app.customer_id": "",
      "app.guest_session_id": "",
      "app.guest_token_hash": "",
      "app.admin_user_id": adminUserId,
    });
  });

  test.each([
    ["an unknown kind", { kind: "owner" }],
    ["a customer without an id", { kind: "customer" }],
    ["a customer with a malformed id", { kind: "customer", customerId: "1" }],
    ["a guest without a session hash", { kind: "guest" }],
    [
      "a guest with a raw token instead of a hash",
      { kind: "guest", guestSessionHash: "raw-cookie-token" },
    ],
    ["staff without an admin user id", { kind: "staff" }],
    ["a system actor carrying a customer id", { kind: "system", customerId }],
  ])("rejects %s with a safe error", (_label, input) => {
    expect(() => actorSettings(input as unknown as DbActor)).toThrow(
      InvalidDbActorError,
    );
    try {
      actorSettings(input as unknown as DbActor);
    } catch (error) {
      expect(String(error)).not.toContain("raw-cookie-token");
      expect(String(error)).not.toContain(customerId);
    }
  });
});

describe("actorSettingsQuery", () => {
  test("sets all five settings transaction-locally with bound parameters", () => {
    const query = dialect.sqlToQuery(
      actorSettingsQuery({ kind: "customer", customerId }),
    );
    expect(query.sql.match(/set_config\(/g)).toHaveLength(5);
    expect(query.sql).not.toContain(customerId);
    expect(query.params).toEqual([
      "app.actor",
      "customer",
      "app.customer_id",
      customerId,
      "app.guest_session_id",
      "",
      "app.guest_token_hash",
      "",
      "app.admin_user_id",
      "",
    ]);
    expect(query.sql.match(/, true\)/g)).toHaveLength(5);
  });
});

describe("withActor", () => {
  function fakeDatabase() {
    const executed: SQL[] = [];
    const tx = {
      execute: async (query: SQL) => {
        executed.push(query);
        return [];
      },
    };
    let transactions = 0;
    const db = {
      transaction: async <T>(fn: (inner: typeof tx) => Promise<T>) => {
        transactions += 1;
        return fn(tx);
      },
    };
    return { db, executed, transactionCount: () => transactions };
  }

  test("applies settings inside the transaction before running the callback", async () => {
    const { db, executed, transactionCount } = fakeDatabase();
    const result = await withActor(db, { kind: "system" }, async (tx) => {
      expect(executed).toHaveLength(1);
      await tx.execute(sql`select 1`);
      return "done";
    });
    expect(result).toBe("done");
    expect(transactionCount()).toBe(1);
    const first = executed[0];
    expect(first).toBeDefined();
    if (first) {
      expect(dialect.sqlToQuery(first).params).toContain("system");
    }
  });

  test("never starts a transaction for an invalid actor", async () => {
    const { db, transactionCount } = fakeDatabase();
    await expect(
      withActor(db, { kind: "staff" } as unknown as DbActor, async () => 1),
    ).rejects.toThrow(InvalidDbActorError);
    expect(transactionCount()).toBe(0);
  });
});
