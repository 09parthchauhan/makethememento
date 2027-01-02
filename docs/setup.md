# Setup boundaries and operations

## Scope

The initial setup established scaffolding without tables, APIs, auth behavior,
products, or jobs. The only page still identifies the repository as a scaffold.
Approved foundation additions are listed below; product features remain deferred.

All requested stack packages are present. Setup did not connect them to live
accounts. Konva has no customizer implementation. No storage buckets have been
created, no payment requests sent, and no live database migrated in this work.
Phase 1a added the approved `postgres` driver, the Drizzle schema, reviewed
migrations, row-level security and the database access layer described in
[`docs/database-security.md`](database-security.md); migrations have run only
against the disposable integration-test database. Phase 1b (auth part) added
sign-in on top of that schema with the already-installed next-auth package;
no new dependency was needed. See "Sign-in flow" below.
Phase 1b (storage part) adds shared bucket definitions, a server-only RLS-gated
signed-link service, and an opt-in provisioning script. No storage provisioning
or Supabase request was run. See [storage boundaries](storage.md) for the service
contract, access limits, safe errors, and operational requirements.

## Runtime and commands

Use the Node version in `.node-version` and the package manager in `package.json`.
`.nvmrc` mirrors `.node-version` for nvm, which does not read `.node-version`;
keep both files on the same version.
The machine initially had Node 20 and no `pnpm` executable. Verification uses
cache-local Node 24 and Corepack; no global runtime or skill configuration is
changed. Developers must select Node 24 in their own shell or runtime manager.

Before installing dependencies, enable Corepack so `pnpm` resolves to the
version pinned in `package.json`. If Corepack is unavailable, install that
version globally with npm instead. Then check the version:

```sh
corepack enable    # fallback: npm install -g pnpm@12.21.0
pnpm -v            # expect 12.21.0
pnpm install --frozen-lockfile
```

`pnpm-workspace.yaml` contains pnpm 12 settings, even though this is one
application. Strict peer checks and install-script review stay enabled.
Automatic peer installation is disabled so new libraries cannot arrive as
unreviewed direct requirements. Only the listed build scripts are allowed.
Protobuf's optional version-format warning script is explicitly denied.
Dependency-provided agent skill linking is disabled.

The pre-commit hook runs lint-staged: staged code lint, staged formatting,
full typecheck, and related Vitest tests. Vendored skills, the lockfiles, and the
user's architecture document are excluded from rewriting. The initial commit
runs the hook without bypassing it.

CI runs frozen installation, lint, formatting, typecheck, unit tests,
integration tests against a disposable `postgres:17` service database,
an offline build, actual startup/header checks, and a dependency audit at **all**
severities. The workflow uses read-only repository permissions and does not use
production secrets.
Dependabot covers npm and GitHub Actions. Hosting CI settings, protected branches,
and required checks must be configured in GitHub after a remote exists.

## Environment boundaries

`.env.example` lists the 14 architecture variables, the 3 approved Phase 1b
additions (`AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `EMAIL_FROM`) and the admin MFA
key `TWO_FACTOR_ENCRYPTION_KEY`, all with empty values. That makes 18 required
variables. The optional `TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS` (commented out, used
only during key rotation) is not counted. The file also lists the optional
server-only `MOCK_MODE` switch and `TEST_DATABASE_URL` for integration tests,
which the application never reads. The 18 required service variables are
server-only. `src/lib/env.ts` imports
`server-only`, uses Zod, rejects missing/blank values and malformed URLs, and
reports invalid names without raw input. Instrumentation imports it during
server initialization and exits 1 on failure. Next.js can otherwise log a hook
error but retain a listening process.
`src/lib/env.public.ts` exposes an empty, strict public schema: the architecture
does not define any public variables. No `NEXT_PUBLIC_` variables were invented.

For frontend development without service credentials, set `MOCK_MODE=true`
only while running the actual Next.js development server. Startup confirms this
using Next.js's resolved server phase; setting `NODE_ENV=development` alone,
including when starting a production build, does not enable mock mode. Startup
then validates only the allowlisted frontend environment (currently empty) and
does not load backend configuration. Database, auth, email, Redis and storage
operations refuse calls with a descriptive error; they never return simulated
success. The real Auth.js configuration cannot be imported in mock mode, so
`/api/auth/*` routes fail there by design: authentication services must remain
unavailable. Production rejects `MOCK_MODE=true` and unsupported non-empty
values. An unset, empty, or exact `false` value preserves full backend
environment validation.

The user approved fake, process-local configuration for offline verification.
`scripts/verification-env.mjs` replaces all 18 required app variables only in its child
process. `.invalid` hosts and non-secret markers cannot configure real services.
This helper remains separate from development mock mode and is only for offline
setup verification. It does not enable mock storefront data.
Validation requires `AUTH_SECRET` of at least 32 characters and, when
`NODE_ENV` is `production` (`next build`, `next start`), an `https:` `APP_URL`;
local development and tests may keep plain-HTTP localhost. The helper therefore
uses the never-contacted `https://store.invalid` for `APP_URL`; the verification
server still listens on loopback.
Never run deployment or real integration commands through this helper.

Development, staging, and live still need separate databases, buckets, accounts,
and credentials. Never send real credentials through prompts.

### Storage configuration and provisioning

Storage uses the existing `STORAGE_URL` and `STORAGE_KEY`; no new variable or
dependency is required. Use the Supabase project base URL and a privileged
server-only storage key, never a public/browser variable. The application
validates these through `src/lib/env.ts`. Tests inject fake storage clients.

`scripts/setup-storage.mjs` imports the same four-bucket list as the application.
It reads only exported shell storage variables, never `.env` files. It refuses
without `--confirm` and refuses `.invalid` hosts before creating a client.
A confirmed run creates missing buckets and fixes incorrect visibility without
rewriting correct buckets. It prints only bucket names and actions, never keys.

Do not run the setup CLI or contact Supabase without separate approval for the
selected environment. For the approved command and failure/retry behavior, see
[storage provisioning](storage.md#provisioning-explicit-operator-approval-required).
Only `product-images` is public; all three customer/design buckets must remain
private. No storage upload routes or permissive object policies are introduced.

## Sign-in flow

Phase 1b's auth part lives in `src/server/auth` behind `/api/auth/*` (Auth.js v4,
already an approved dependency; the adapter is written in-repo against the Phase 1a
tables). Sessions are database rows holding only the SHA-256 hash of the cookie
token; OAuth tokens are never stored. All adapter and guard queries run through
`withDbActor`.

- **Customers** sign in with Google or a single-use email link (15 minutes, sent
  through Resend). Link requests are rate limited per email (5/hour) and per IP
  (20/hour) through Upstash sliding windows; the Redis keys are HMACs, so neither
  addresses nor IPs are stored there. Limiter failures refuse the request.
- **Google may link to an existing customer** only when Google reports the email as
  verified and it equals the customer's email. Email-link sign-in never links
  accounts. Auth.js links a new Google account to the customer behind the session
  cookie, so the `signIn` callback also resolves that cookie (hashed-token lookup,
  database-time expiry, no `getServerSession`) and refuses when that customer's
  email differs from the verified Google email. Auth.js's `SessionStore` joins
  every cookie whose name starts with the session cookie name (chunks and any
  other suffix). `readSessionToken` in `src/server/auth/session-cookie.ts`
  mirrors that logic rather than calling it, and `session-cookie.test.ts` checks
  parity against the pinned `SessionStore`, so chunked or oddly suffixed cookies
  cannot hide a session from this check; re-verify when upgrading `next-auth`.
  A missing, malformed, unknown or
  expired cookie counts as no session and signs in normally; the adapter's
  `getSessionAndUser` returns no session for the same cases, because Auth.js does
  not check expiry before linking. A failed lookup refuses the sign-in.
- **Staff and admins sign in with Google only.** A role exists only while an
  enabled `admin_users` row matches the customer's email. Emails present in
  `admin_users` (enabled or not) and deleted customers get no email link; the
  response looks the same as for everyone else, and arrives after a random
  250–750 ms delay (`src/server/auth/suppressed-delay.ts`) so it is not obviously
  faster than a real send. This narrows the timing gap; it is not a
  constant-time guarantee. Staff and admin sessions end at
  most 12 hours after sign-in and die when they predate the admin_users row, so a
  role change requires a fresh Google sign-in. Admin MFA is enforced
  unconditionally, with no runtime switch: `requireStaffOrAdmin` and `requireAdmin`
  throw `MfaRequiredError` (403 `mfa_required`) unless the session holds a fresh
  MFA verification, and admin pages redirect such sessions to `/admin/mfa`. Only
  the narrow `requirePrivilegedIdentity` guard behind `/admin/mfa` and
  `/api/admin/mfa/{enroll,confirm,verify}` serves sessions that have not passed
  MFA. The retired `ADMIN_MFA_ENFORCED` and `TWO_FACTOR_ALLOW_LEGACY_V1` switches
  are ignored, and a weakening value fails startup in real production. See
  [admin MFA](admin-mfa.md).
- **Guests** get a 30-day HttpOnly `__Host-mm_guest` cookie (`mm_guest` on plain
  http) holding a 256-bit token; only its hash reaches the database.
- `NEXTAUTH_URL` is pinned to `APP_URL` at startup so callback and email links
  never follow the Host header. The guards in `src/server/auth/guards.ts`
  (`requireCustomer`, `requireStaffOrAdmin`, `requireAdmin`) throw
  `UnauthenticatedError` (401) or `ForbiddenError` (403) and do not extend
  sessions.

## Security headers

`next.config.ts` configures CSP, HSTS in production, frame denial, referrer policy,
MIME sniffing protection, and disabled camera/microphone/geolocation permissions.
`src/proxy.ts` replaces any inbound nonce/CSP with a cryptographically random
nonce for each request. It forwards CSP to Next.js so framework scripts receive
the matching nonce, then sets the response policy. The layout is dynamic so
nonce-bearing HTML is never statically reused.

Production scripts do not permit `unsafe-inline` or `unsafe-eval`. Development
permits eval for Next.js tooling and localhost WebSockets for HMR. Inline styles
remain permitted for React style props. Static assets receive the restrictive
fallback policy. No third-party script, image, frame, or connection origins have
been allowed yet: review narrowly scoped origins when implementing an integration.

`form-action` is `'self' https://accounts.google.com`. Google sign-in posts a
form to `/api/auth/signin/google`, which answers with a 302 to Google's OAuth
page, and browsers apply `form-action` to that redirect as well. Only that exact
origin is allowed: no wildcards, no scheme-only sources, and no other directive is
loosened. Unit tests in `src/lib/security-headers.test.ts` enforce this. The
built-in Auth.js sign-in page loads its Google logo from `authjs.dev`; `img-src`
deliberately stays `'self' data: blob:`, so that logo is blocked until the
store's own sign-in page replaces the built-in one.
Razorpay Checkout will not work under the current scaffold-only policy.

## Dependency compatibility and audit pins

Versions are exact and `pnpm-lock.yaml` is committed. The latest TypeScript,
ESLint, and Vitest major versions could not all satisfy the current Next.js
lint/test ecosystem's published peers without adding a new direct Vite dependency.
The setup uses TypeScript 6.0, ESLint 9, and Vitest 4 compatible releases instead.
ESLint 9 and several legacy transitive packages emit deprecation notices on
fresh resolution. Do not suppress or represent these as a warning-free
dependency graph. ESLint 10 requires compatible upstream React/import/a11y plugins.
`pnpm peers check` also reports declaration notices for transitive Babel,
OpenTelemetry core, and Vite peers, while confirming their installed versions
are satisfied. The project does not directly use those APIs; no dependency was
added merely to suppress those notices.

Scoped overrides in `pnpm-workspace.yaml` are documented, not audit exceptions:

- Inngest 4 still requires OpenTelemetry 2 while its wide auto-instrumentation
  range selects OpenTelemetry 3. Pin auto-instrumentation to 0.81.0 within
  Inngest's declared range and API to 1.9.1 to satisfy both Inngest and Sentry.
- Drizzle Kit's legacy loader otherwise selects vulnerable esbuild 0.18.
  Pin that loader's esbuild to the patched 0.25.12 release:
  [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99).
- Inngest's GCP detection subtree selects an old glob through rimraf. Pin only
  rimraf's glob to 14.0.6, also selecting patched minimatch:
  [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4),
  [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249).

Review and remove overrides when upstream publishes a compatible patched graph.
Dependency audit and basic CLI/import verification cannot prove future
integrations work; exercise their real flows during the appropriate approved phase.

## Verification coverage and deferred work

The empty Vitest command was exercised before adding setup tests. Current unit
tests cover each documented variable being missing, empty, or whitespace-only,
URL validation, safe errors, public/server separation, fatal initialization,
and security policies.
There are no product-feature tests or browser journeys because no features exist.
Playwright is configured without recording sensitive artifacts. Its future
test-payment journey must include failure, replay, and authorization cases.

After building with the fake configuration, run `node scripts/verify-startup.mjs`.
It starts fresh loopback-only Next.js processes, checks all 18 missing-variable
cases, development startup failure, production responses, nonce uniqueness and
spoofing protection, framework script nonces, headers on HTML/static assets,
the auth endpoints (providers list, anonymous session, CSRF refusal), and the
absence of a product API. It refuses to run if local `.env` files exist:
use a clean checkout rather than moving or deleting user configuration.
It never uses real service credentials.
An empty Playwright check can use.
`node scripts/verification-env.mjs corepack pnpm e2e`; it exercises configuration
and server startup but no browser journey.

No database migration is run during setup verification. Test Drizzle generation
only against the empty schema and a temporary output directory.
Live service connectivity, browser e2e flows, live RLS, two-factor admin login,
USD enablement, monitoring, restore tests, and deployment remain unverified.
The Phase 1b storage tests additionally verify local database RLS using a fake
storage provider, including cross-owner refusal and staff-only print links.
That local verification does not establish live Supabase ACLs or real signed-URL
expiry; those still need a separately approved provider check. Unknown designs
and expired designs removed by cleanup return the same safe typed error; there
is no design-expiry column or retention job in this scope.

Preserve the open questions in `architecture.md`: print specifications, edge
mode, upload limits and resolution policy, proof approval, shipping/tax, account
readiness, retention, branding/domain, email DNS, and legal/refund policies.
Ask for answers before implementing the affected behavior.
