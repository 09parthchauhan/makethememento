import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { afterEach, describe, expect, test, vi } from "vitest";

const createPostgres = vi.hoisted(() => vi.fn());
vi.mock("postgres", () => ({ default: createPostgres }));

import { seedDevelopmentDatabase } from "../../scripts/seed-dev";

// Guard tests: the script must refuse before touching any network.
const script = resolve(process.cwd(), "scripts/seed-dev.ts");

function runSeed(databaseUrl?: string, MOCK_MODE?: string) {
  return spawnSync(process.execPath, [script], {
    env: {
      NODE_ENV: "test",
      ...(MOCK_MODE === undefined ? {} : { MOCK_MODE }),
      ...(databaseUrl === undefined ? {} : { DATABASE_URL: databaseUrl }),
    },
    encoding: "utf8",
    timeout: 30_000,
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("development seed guard", () => {
  test("refuses mock mode before validating or creating a database client", async () => {
    await expect(
      seedDevelopmentDatabase({
        DATABASE_URL: "not-a-database-url",
        MOCK_MODE: "true",
      }),
    ).rejects.toThrow("Operator commands require MOCK_MODE to be disabled.");
    expect(createPostgres).not.toHaveBeenCalled();
  });

  test("allows the seed flow with mock mode unset using an isolated client", async () => {
    const statements: string[] = [];
    const query = Object.assign(
      vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        statements.push(`${strings.join("?")} [${values.length}]`);
        return [];
      }),
      {
        unsafe: vi.fn(async (statement: string) => {
          statements.push(statement);
          return [];
        }),
        json: vi.fn((value: unknown) => value),
      },
    );
    const sql = {
      begin: vi.fn(async (callback: (tx: typeof query) => Promise<unknown>) =>
        callback(query),
      ),
      end: vi.fn(async () => {}),
    };
    createPostgres.mockReturnValue(sql);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await seedDevelopmentDatabase({
      DATABASE_URL: "postgresql://user:local@localhost:5432/store_test",
      MOCK_MODE: undefined,
    });

    expect(createPostgres).toHaveBeenCalledExactlyOnceWith(
      "postgresql://user:local@localhost:5432/store_test",
      expect.objectContaining({ max: 1, prepare: false }),
    );
    expect(sql.begin).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    expect(query.unsafe).toHaveBeenCalledTimes(2);
    // Five buy products (one or more per category), one quote product, then
    // sizes, then templates.
    expect(query).toHaveBeenCalledTimes(8);
    expect(statements).toHaveLength(10);
    expect(statements.some((s) => s.includes("purchase_mode"))).toBe(true);
    expect(sql.end).toHaveBeenCalledExactlyOnceWith();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("Development seed complete"),
    );
  });

  test("CLI refuses mock mode before connecting", () => {
    const result = runSeed(
      "postgresql://user:seed-guard-secret@localhost:5432/store",
      "true",
    );
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.status).toBe(1);
    expect(output).toContain(
      "Operator commands require MOCK_MODE to be disabled.",
    );
    expect(output).not.toContain("seed-guard-secret");
  });

  test("refuses a remote database before connecting", () => {
    const result = runSeed(
      "postgresql://user:seed-guard-secret@db.example.com:5432/store",
    );
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.status).toBe(1);
    expect(output).toContain("local");
    expect(output).not.toContain("seed-guard-secret");
    expect(output).not.toContain("db.example.com");
  });

  test("refuses when DATABASE_URL is not set", () => {
    const result = runSeed();
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.status).toBe(1);
    expect(output).toContain("DATABASE_URL");
  });

  test("refuses a non-Postgres URL", () => {
    const result = runSeed("https://localhost/not-a-database");
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.status).toBe(1);
    expect(output).toContain("DATABASE_URL");
  });
});
