import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

const SAFE_HELP =
  "Integration tests need TEST_DATABASE_URL: a Postgres URL whose database name ends in _test.";

/**
 * Accepts only Postgres URLs for databases named *_test, so integration tests
 * can never reset a development, staging or live database. Errors never echo
 * the URL because it may contain a password.
 */
export function validateTestDatabaseUrl(value: string | undefined): string {
  const url = value?.trim();
  if (!url) {
    throw new Error(`TEST_DATABASE_URL is not set. ${SAFE_HELP}`);
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`TEST_DATABASE_URL is not a valid URL. ${SAFE_HELP}`);
  }
  if (!/^postgres(?:ql)?:$/.test(parsed.protocol)) {
    throw new Error(`TEST_DATABASE_URL is not a Postgres URL. ${SAFE_HELP}`);
  }
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!name.endsWith("_test")) {
    throw new Error(
      `Refusing to run: the test database name must end in _test. ${SAFE_HELP}`,
    );
  }
  return url;
}

/** Reads only TEST_DATABASE_URL, from the environment or .env.local. */
export function requireTestDatabaseUrl(): string {
  const fromEnvironment = process.env.TEST_DATABASE_URL;
  if (fromEnvironment?.trim()) {
    return validateTestDatabaseUrl(fromEnvironment);
  }
  const file = resolve(process.cwd(), ".env.local");
  const fromFile = existsSync(file)
    ? parseEnv(readFileSync(file, "utf8")).TEST_DATABASE_URL
    : undefined;
  return validateTestDatabaseUrl(fromFile);
}
