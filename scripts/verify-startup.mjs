import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir } from "node:fs/promises";
import { createServer } from "node:net";

import { verificationEnv } from "./verification-env.mjs";

// Requires `pnpm build` first. Uses loopback only, never real service credentials.
const files = await readdir(process.cwd());
assert.ok(
  !files.some((file) => file.startsWith(".env") && file !== ".env.example"),
  "Run startup verification in a clean checkout without local .env files. Never move or delete user files automatically.",
);
const names = Object.keys(verificationEnv);
const base = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
for (const name of names) delete base[name];
delete base.MOCK_MODE;
delete base.NEXT_PHASE;

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

async function launch(mode, variables) {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      mode,
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    { env: { ...base, ...variables }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  let markReady;
  const ready = new Promise((resolve) => {
    markReady = resolve;
  });
  const append = (chunk) => {
    output += chunk.toString();
    if (/Ready in/.test(output)) markReady("ready");
  };
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  const closed = once(child, "close");
  const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);

  return {
    port,
    ready,
    closed,
    output: () => output,
    async cleanup() {
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
      await closed;
    },
  };
}

for (const missing of [null, ...names]) {
  const variables = missing === null ? {} : { ...verificationEnv };
  if (missing) delete variables[missing];
  const run = await launch("start", { NODE_ENV: "production", ...variables });
  try {
    const [code, signal] = await run.closed;
    assert.equal(signal, null, "Startup timed out rather than failing");
    assert.equal(code, 1, "Missing configuration must terminate startup");
    assert.match(run.output(), /Invalid server environment variables:/);
    if (missing) assert.ok(run.output().includes(missing));
  } finally {
    await run.cleanup();
  }
}
console.log(
  `PASS: production startup exits 1 for all missing configuration and each of ${names.length} omitted variables.`,
);

const dev = await launch("dev", { NODE_ENV: "development" });
try {
  const [code, signal] = await dev.closed;
  assert.equal(signal, null, "Development startup timed out");
  assert.equal(code, 1, "Missing configuration must terminate dev startup");
  assert.match(dev.output(), /Invalid server environment variables:/);
} finally {
  await dev.cleanup();
}
console.log("PASS: development startup exits 1 for missing configuration.");

const devMock = await launch("dev", {
  NODE_ENV: "development",
  MOCK_MODE: "true",
});
try {
  const state = await Promise.race([
    devMock.ready,
    devMock.closed.then(() => "exit"),
  ]);
  assert.equal(
    state,
    "ready",
    "MOCK_MODE=true must start only in the actual Next.js development-server phase",
  );
  const response = await fetch(`http://127.0.0.1:${devMock.port}`, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200);
} finally {
  await devMock.cleanup();
}
console.log(
  "PASS: development mock mode starts in the actual Next.js development-server phase.",
);

for (const [mockMode, expected] of [
  ["true", /MOCK_MODE=true is prohibited when NODE_ENV=production\./],
  ["TRUE", /MOCK_MODE must be unset, empty, or false in production\./],
  ["1", /MOCK_MODE must be unset, empty, or false in production\./],
]) {
  const run = await launch("start", {
    ...verificationEnv,
    NODE_ENV: "production",
    MOCK_MODE: mockMode,
  });
  try {
    const [code, signal] = await run.closed;
    assert.equal(
      signal,
      null,
      "Startup timed out rather than rejecting mock mode",
    );
    assert.equal(code, 1, `Production MOCK_MODE=${mockMode} must fail startup`);
    assert.match(run.output(), expected);
  } finally {
    await run.cleanup();
  }
  console.log(`PASS: production startup rejects MOCK_MODE=${mockMode}.`);
}

const builtMock = await launch("start", {
  NODE_ENV: "development",
  MOCK_MODE: "true",
});
try {
  const [code, signal] = await builtMock.closed;
  assert.equal(signal, null, "Built server startup timed out");
  assert.equal(
    code,
    1,
    "A production-built server must not activate mock mode",
  );
  assert.match(
    builtMock.output(),
    /MOCK_MODE=true is only allowed during the Next.js development server phase\./,
  );
} finally {
  await builtMock.cleanup();
}
console.log(
  "PASS: a production-built server cannot activate mock mode with NODE_ENV=development.",
);

const live = await launch("start", {
  ...verificationEnv,
  NODE_ENV: "production",
  MOCK_MODE: "false",
});
try {
  const state = await Promise.race([
    live.ready,
    live.closed.then(() => "exit"),
  ]);
  assert.equal(state, "ready", "Configured server failed to start");
  const url = `http://127.0.0.1:${live.port}`;
  const first = await fetch(url, {
    headers: {
      "x-nonce": "attacker",
      "Content-Security-Policy": "script-src *",
    },
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(first.status, 200);
  const policy = first.headers.get("content-security-policy");
  const nonce = policy?.match(/'nonce-([^']+)'/)?.[1];
  assert.ok(nonce && nonce !== "attacker");
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'|'unsafe-eval'/);
  assert.equal(first.headers.get("x-frame-options"), "DENY");
  assert.equal(
    first.headers.get("referrer-policy"),
    "strict-origin-when-cross-origin",
  );
  assert.equal(
    first.headers.get("strict-transport-security"),
    "max-age=31536000; includeSubDomains",
  );
  const html = await first.text();
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)];
  assert.ok(scripts.length > 0);
  for (const script of scripts) {
    assert.ok(
      script[1].includes(`nonce="${nonce}"`),
      "Framework script lacks the matching CSP nonce",
    );
  }
  assert.ok(!html.includes("verification-only-"));
  const second = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  assert.notEqual(second.headers.get("content-security-policy"), policy);
  // Rejected by input validation before any database access, so this needs
  // no database and still proves the public route is served with headers.
  const badQuery = await fetch(`${url}/api/products?category=unknown`, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(badQuery.status, 400, "Public product API must validate input");
  assert.equal(badQuery.headers.get("x-frame-options"), "DENY");
  assert.equal((await badQuery.json()).error?.code, "invalid_input");
  const providers = await fetch(`${url}/api/auth/providers`, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(providers.status, 200);
  assert.deepEqual(Object.keys(await providers.json()).sort(), [
    "email",
    "google",
  ]);
  const anonymous = await fetch(`${url}/api/auth/session`, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(anonymous.status, 200);
  assert.deepEqual(await anonymous.json(), {});
  const anonymousCookies = anonymous.headers.get("set-cookie") ?? "";
  assert.ok(
    !anonymousCookies.includes("next-auth.session-token="),
    "An anonymous request must not receive a session cookie",
  );
  const forged = await fetch(`${url}/api/auth/signin/email`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email: "someone@example.test" }),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(forged.status, 302);
  assert.match(
    forged.headers.get("location") ?? "",
    /\/api\/auth\/signin\?csrf=true$/,
    "Email sign-in without a CSRF token must be refused",
  );
  const assetPath = scripts
    .map((script) => script[1].match(/src="([^"]+)"/)?.[1])
    .find((path) => path?.startsWith("/_next/static/"));
  assert.ok(assetPath);
  const asset = await fetch(`${url}${assetPath}`, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get("x-frame-options"), "DENY");
  assert.ok(asset.headers.get("content-security-policy"));
  assert.doesNotMatch(live.output(), /\bwarn(?:ing)?\b/i);
  console.log(
    "PASS: HTTP, headers, unique unspoofable CSP/script nonces, static assets, auth endpoints, and public catalogue input validation.",
  );
} finally {
  await live.cleanup();
}
