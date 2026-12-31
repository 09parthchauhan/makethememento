const SAFE_HELP =
  "Integration tests need TEST_DATABASE_URL: a Postgres URL on localhost or 127.0.0.1 whose database name ends in _test.";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
// The GitHub Actions service container name, accepted only when CI=true.
const CI_SERVICE_HOST = "postgres";
// libpq-style query parameters that would redirect the connection elsewhere.
const HOST_OVERRIDE_PARAMS = ["host", "hostaddr"];

export type TestDatabaseUrlOptions = { ci: boolean };

/**
 * Accepts only Postgres URLs for local databases named *_test. Integration
 * setup resets data and runs CREATE ROLE ... BYPASSRLS, so it must never reach
 * a development, staging, live or any remote database. Errors never echo the
 * URL or host because they may contain a password or infrastructure names.
 */
export function validateTestDatabaseUrl(
  value: string | undefined,
  options: TestDatabaseUrlOptions,
): string {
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
  const host = parsed.hostname.toLowerCase();
  const hostAllowed =
    LOCAL_HOSTS.has(host) || (options.ci && host === CI_SERVICE_HOST);
  const hostOverridden = HOST_OVERRIDE_PARAMS.some((name) =>
    parsed.searchParams.has(name),
  );
  if (!hostAllowed || hostOverridden) {
    throw new Error(
      `Refusing to run: the test database host must be localhost or 127.0.0.1 (or the CI service host when CI=true). ${SAFE_HELP}`,
    );
  }
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!name.endsWith("_test")) {
    throw new Error(
      `Refusing to run: the test database name must end in _test. ${SAFE_HELP}`,
    );
  }
  return url;
}

/** Reads only TEST_DATABASE_URL from the process environment, never a file. */
export function requireTestDatabaseUrl(): string {
  return validateTestDatabaseUrl(process.env.TEST_DATABASE_URL, {
    ci: process.env.CI === "true",
  });
}
