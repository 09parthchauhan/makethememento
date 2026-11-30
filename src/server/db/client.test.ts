import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type { DbActor } from "./actor";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { DATABASE_URL: "postgresql://app:fake@127.0.0.1:1/client_test_dev" },
}));

const executed: SQL[] = [];
const fakeTx = {
  execute: vi.fn(async (query: SQL) => {
    executed.push(query);
    return [];
  }),
};
const fakeDb = {
  transaction: vi.fn(async (fn: (tx: typeof fakeTx) => Promise<unknown>) =>
    fn(fakeTx),
  ),
};
const fakeClient = { end: vi.fn() };

vi.mock("postgres", () => ({ default: vi.fn(() => fakeClient) }));
vi.mock("drizzle-orm/postgres-js", () => ({ drizzle: vi.fn(() => fakeDb) }));

const dialect = new PgDialect();

async function loadClient() {
  const postgres = (await import("postgres")).default;
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const client = await import("./client");
  return {
    client,
    postgres: vi.mocked(postgres),
    drizzle: vi.mocked(drizzle),
  };
}

beforeEach(() => {
  vi.resetModules();
  executed.length = 0;
  delete (globalThis as { __mmDatabase?: unknown }).__mmDatabase;
});

describe("database client", () => {
  test("does not open a connection pool on import", async () => {
    const { postgres } = await loadClient();
    expect(postgres).not.toHaveBeenCalled();
  });

  test("creates one pool from DATABASE_URL without prepared statements", async () => {
    const { client, postgres, drizzle } = await loadClient();
    await client.withDbActor({ kind: "public" }, async () => "first");
    await client.withDbActor({ kind: "public" }, async () => "second");

    expect(postgres).toHaveBeenCalledTimes(1);
    expect(postgres).toHaveBeenCalledWith(
      "postgresql://app:fake@127.0.0.1:1/client_test_dev",
      expect.objectContaining({ prepare: false }),
    );
    expect(drizzle).toHaveBeenCalledTimes(1);
    expect(drizzle).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ schema: expect.any(Object) }),
    );
  });

  test("runs the callback in a transaction after applying actor settings", async () => {
    const { client } = await loadClient();
    const result = await client.withDbActor({ kind: "system" }, async (tx) => {
      expect(tx).toBe(fakeTx);
      expect(executed).toHaveLength(1);
      return "done";
    });
    expect(result).toBe("done");
    const [settings] = executed;
    expect(settings && dialect.sqlToQuery(settings).params).toContain("system");
  });

  test("rejects an invalid actor before starting a transaction", async () => {
    const { client } = await loadClient();
    await expect(
      client.withDbActor(
        { kind: "staff" } as unknown as DbActor,
        async () => 1,
      ),
    ).rejects.toThrow("Invalid database actor.");
    expect(fakeDb.transaction).not.toHaveBeenCalled();
  });
});
