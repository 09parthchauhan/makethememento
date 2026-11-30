import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { describe, expect, test } from "vitest";

// Guard tests: the script must refuse before touching any network.
const script = resolve(process.cwd(), "scripts/seed-dev.ts");

function runSeed(databaseUrl?: string) {
  return spawnSync(process.execPath, [script], {
    env: {
      NODE_ENV: "test",
      ...(databaseUrl === undefined ? {} : { DATABASE_URL: databaseUrl }),
    },
    encoding: "utf8",
    timeout: 30_000,
  });
}

describe("development seed guard", () => {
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
