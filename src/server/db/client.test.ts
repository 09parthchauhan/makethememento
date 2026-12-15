import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { DbActor } from "./actor";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { DATABASE_URL: "postgresql://app:fake@127.0.0.1:1/client_test_dev" },
}));

const dialect = new PgDialect();

const SAFE_ROLE = { superuser: false, bypass_rls: false, member: true };
let roleRows: unknown = [SAFE_ROLE];
let roleFailure: Error | undefined;

const isRoleCheck = (query: SQL) =>
  dialect.sqlToQuery(query).sql.includes("pg_roles");

const executed: SQL[] = [];
const fakeTx = {
  execute: vi.fn(async (query: SQL) => {
    executed.push(query);
    if (isRoleCheck(query)) {
      if (roleFailure) throw roleFailure;
      return roleRows;
    }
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
  roleRows = [SAFE_ROLE];
  roleFailure = undefined;
  delete (globalThis as { __mmDatabase?: unknown }).__mmDatabase;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("database client", () => {
  test("does not open a connection pool on import", async () => {
    const { postgres } = await loadClient();
    expect(postgres).not.toHaveBeenCalled();
  });

  test("blocks database calls in development mock mode before creating a pool", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PHASE", "phase-development-server");
    vi.stubEnv("MOCK_MODE", "true");
    const { client, postgres } = await loadClient();

    expect(() =>
      client.withDbActor({ kind: "public" }, async () => "must not run"),
    ).toThrow(
      "Backend services are unavailable while MOCK_MODE=true in development.",
    );
    expect(postgres).not.toHaveBeenCalled();
    expect(fakeDb.transaction).not.toHaveBeenCalled();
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
      expect(executed).toHaveLength(2);
      return "done";
    });
    expect(result).toBe("done");
    const settings = executed.at(-1);
    expect(settings && dialect.sqlToQuery(settings).params).toContain("system");
  });

  test("checks the effective role in the transaction before actor settings", async () => {
    const { client } = await loadClient();
    await client.withDbActor({ kind: "public" }, async () => "ok");
    const [check, settings] = executed;
    expect(check && isRoleCheck(check)).toBe(true);
    const text = check ? dialect.sqlToQuery(check).sql : "";
    expect(text).toContain("current_user");
    expect(text).toContain("rolsuper");
    expect(text).toContain("rolbypassrls");
    expect(text).toMatch(/pg_has_role\(current_user, 'mm_app', 'USAGE'\)/);
    expect(settings && isRoleCheck(settings)).toBe(false);
  });

  test("checks the role on every transaction, not once per pool", async () => {
    const { client } = await loadClient();
    await client.withDbActor({ kind: "public" }, async () => 1);
    roleRows = [{ ...SAFE_ROLE, superuser: true }];
    const callback = vi.fn(async () => 2);
    await expect(
      client.withDbActor({ kind: "public" }, callback),
    ).rejects.toThrow("Database role is not permitted.");
    expect(callback).not.toHaveBeenCalled();
  });

  test.each<[string, () => void]>([
    ["a superuser", () => (roleRows = [{ ...SAFE_ROLE, superuser: true }])],
    [
      "a BYPASSRLS role",
      () => (roleRows = [{ ...SAFE_ROLE, bypass_rls: true }]),
    ],
    [
      "a role without mm_app",
      () => (roleRows = [{ ...SAFE_ROLE, member: false }]),
    ],
    ["a missing role row", () => (roleRows = [])],
    ["several role rows", () => (roleRows = [SAFE_ROLE, SAFE_ROLE])],
    [
      "a malformed role row",
      () => (roleRows = [{ superuser: "f", bypass_rls: "f", member: "t" }]),
    ],
    [
      "a null member result",
      () => (roleRows = [{ ...SAFE_ROLE, member: null }]),
    ],
    ["a non-array result", () => (roleRows = { rows: [SAFE_ROLE] })],
    [
      "a failing role query",
      () =>
        (roleFailure = new Error(
          'role "mm_app" does not exist; password=synthetic-secret',
        )),
    ],
  ])("refuses %s before running the callback", async (_label, arrange) => {
    arrange();
    const { client } = await loadClient();
    const callback = vi.fn(async () => "ran");
    const error: unknown = await client
      .withDbActor({ kind: "system" }, callback)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: "DatabaseRoleError",
      message: "Database role is not permitted.",
    });
    expect(error).not.toHaveProperty("cause");
    expect(`${String(error)} ${JSON.stringify(error)}`).not.toContain(
      "synthetic-secret",
    );
    expect(callback).not.toHaveBeenCalled();
    expect(executed.filter((query) => !isRoleCheck(query))).toEqual([]);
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
