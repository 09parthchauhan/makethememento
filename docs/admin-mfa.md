# Admin & Staff TOTP MFA

## Overview

Admin and staff accounts require RFC 6238 TOTP Multi-Factor Authentication
(6 digits, 30-second step, HMAC-SHA1, ±1 step skew window, constant-time
comparison, replay protection) implemented with Node's built-in `node:crypto`.
Customer authentication and storefront routes are unchanged.

## Environment variables

- **`TWO_FACTOR_ENCRYPTION_KEY`** (required, server-only): Canonical base64
  for 32 random bytes (`openssl rand -base64 32`). Encrypts TOTP secrets as
  versioned AES-256-GCM **v3** envelopes
  (`v3:<keyId>:<iv>:<tag>:<ciphertext>`). The key id is the first 16 hex
  characters of SHA-256 of the key; it is stored inside every envelope so
  rotation can tell which key wrote it, and it is part of the AAD
  (`mm:mfa-totp:v3:<keyId>:<adminUserId>`), so envelopes cannot be relabelled
  with another key id or transplanted across accounts. Kept separate from
  `AUTH_SECRET` so rotating `AUTH_SECRET` does not invalidate enrolled
  authenticators.
- **`TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS`** (optional, server-only): Canonical
  base64 for 32 random bytes, must differ from the current key. **Decrypt-only**:
  during a key rotation it opens envelopes written under the previous key, and
  each admin's next successful TOTP verification re-encryptes the secret under
  the current key (audit action `mfa.secret_reencrypted`). Remove it once
  every stored envelope has been rewritten; until then, keep both keys
  available (see the rotation runbook).
- **Retired switches — `ADMIN_MFA_ENFORCED` and `TWO_FACTOR_ALLOW_LEGACY_V1`.**
  Both switches are removed. Admin MFA enforcement is unconditional; there is
  no runtime off-switch, and legacy v1/v2 envelopes are not readable. The
  variables are stripped from the validated environment everywhere. In real
  production (`NODE_ENV=production` with `VERCEL_ENV` unset, empty, or
  `"production"`), setting `ADMIN_MFA_ENFORCED` to anything other than
  unset/`""`/`"true"`, or `TWO_FACTOR_ALLOW_LEGACY_V1` to anything other than
  unset/`""`/`"false"`, **fails startup**, so a stale deployment cannot
  silently weaken MFA. Outside real production the values are inert.
  Why removal is safe: enrolment works with enforcement always on (`/admin/mfa`
  and the four MFA endpoints run behind `requirePrivilegedIdentity`, not the
  verified guard), and there are no v1 or v2 envelopes anywhere because there
  are **no real enrolments yet** (the deployment is staging-only). If that
  assumption is wrong for your database, v1/v2 envelopes are unreadable by
  design: run the owner reset procedure below for each affected admin and
  re-enrol.
- **Recovery-code hashing**: single-use recovery codes are hashed with scrypt
  (`N=16384, r=8, p=1`, 32-byte output, hex), salted per admin user
  (`mm:mfa-recovery:v2:<adminUserId>`). The hash deliberately does not depend
  on `TWO_FACTOR_ENCRYPTION_KEY`, so rotating that key never invalidates
  stored recovery codes or locks everyone out.

## Database security & migrations (`0008_admin_mfa.sql`, `0009_admin_mfa_hardening.sql`)

- Forward-only additive migrations preserving `0000`–`0008`.
- `0008` adds `two_factor_pending_secret_encrypted`, `two_factor_pending_expires_at`,
  and `two_factor_last_step` on `admin_users` with consistency check
  constraints; adds `admin_two_factor_recovery_codes` with `FORCE ROW LEVEL
SECURITY` and zero direct `mm_app` privileges; tightens `INSERT` and
  `UPDATE` on `admin_users` to non-MFA columns only.
- `0009` hardens the boundary:
  - `mfa_get_credentials(uuid, text)` replaces the `(uuid)` signature. It
    still requires `app.actor='system'`, but now also requires a live session
    token hash belonging to the target admin's own customer (not expired,
    created after the admin row last changed, customer linked by
    `customer_id` or case-insensitive email). A caller that merely sets
    `app.actor='system'` can no longer obtain another admin's ciphertext.
    See `docs/database-security.md` for the exact remaining exposure.
  - `mfa_reencrypt_secret(uuid, text, text, text)` rewrites the stored
    envelope during a key rotation. It requires the system actor, the exact
    expected current envelope, and that admin's own live, MFA-verified
    session (the same 12-hour windows the guards use); it preserves
    `updated_at` so the verifying session stays live, and writes its
    `mfa.secret_reencrypted` audit row in the same transaction.
  - Trigger `admin_users_access_change_clears_mfa` (`AFTER UPDATE OR DELETE`
    on `admin_users`, SECURITY DEFINER): whenever an admin's role or
    `disabled_at` actually changes (disabled or re-enabled), or the admin row
    is deleted, through owner SQL or through `mm_app`, and whether or not
    `updated_at` changes, every session of that admin loses
    `two_factor_verified_at` and must re-verify at `/admin/mfa`. Other
    updates clear nothing. EXECUTE on the trigger function is revoked from
    PUBLIC, `anon`, `authenticated` and `mm_app`.
- All MFA credential reads/writes execute through narrow `SECURITY DEFINER`
  functions, with one exception: `mm_app` can write
  `sessions.two_factor_verified_at` directly as the system actor, because it
  holds table-level privileges on `sessions`. The definer functions set it
  during confirm, TOTP verify and recovery-code use, and the 0009 trigger
  clears it, but nothing in the database stops `mm_app` from setting it itself
  (see the threat model in `docs/database-security.md`). The functions (`SET search_path = ''`, `REVOKE ALL FROM PUBLIC`, explicit
  `REVOKE ALL` from `anon`/`authenticated` when present, `GRANT EXECUTE TO
mm_app`), each rejecting any caller where `current_setting('app.actor',
true)` is not `'system'`.
- **Migration owner requirement (MFA-003):** `admin_users`, `sessions`,
  `customers`, `admin_audit_log`, and `admin_two_factor_recovery_codes` all
  enforce `FORCE ROW LEVEL SECURITY`. The migration owner creating the
  `SECURITY DEFINER` functions and the 0009 trigger must hold `SUPERUSER` or
  `BYPASSRLS` (verified on PostgreSQL 17 CI and Supabase staging before
  rollout).
- **Mandatory atomic auditing (MFA-001, POST-001):** `mfa_confirm_enrollment`,
  `mfa_record_totp_verification`, `mfa_consume_recovery_code`,
  `mfa_self_reset_account` and `mfa_reencrypt_secret` ALWAYS write their
  `admin_audit_log` rows inside the exact same transaction as the state
  mutation. No `p_write_audit` suppression flag exists. If audit insertion
  fails, the transaction rolls back so no state changes without its audit row.
- **Exact recovery-code validation (POST-002):** `mfa_confirm_enrollment`
  requires a 1-D array of exactly 10 unique, non-null, 64-character lowercase
  hex hashes before enabling MFA.
- **Reset authorization boundary (POST-003):** `mfa_self_reset_account` rejects
  staff accounts, disabled accounts, unverified sessions, cross-account
  sessions, and any method other than `'totp'` or `'recovery'`. Emergency
  `'owner'` resets are NOT exposed to `mm_app` — use the owner SQL runbook
  below.
- `mfa_confirm_enrollment`, `mfa_record_totp_verification` and
  `mfa_reencrypt_secret` intentionally do not bump `admin_users.updated_at`
  so the enrolling/verifying session remains live while unverified sessions
  remain blocked.
- **Operational notes:** Keep NTP clock sync enabled across app and DB hosts
  (TOTP checks use `Date.now()` ±1 step; DB expiry/timestamps use
  `clock_timestamp()`). On non-Vercel hosts, ensure the reverse proxy sets a
  trusted `x-forwarded-for` / `x-real-ip` header so IP-based rate limiting
  does not collapse callers into the shared `"unknown"` bucket.

## Endpoints & guards

| Route                         | Guard                                           | Purpose                                                                                                                |
| ----------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `POST /api/admin/mfa/enroll`  | `requirePrivilegedIdentity()`                   | Creates 15-minute encrypted pending secret (refuses if already enabled).                                               |
| `POST /api/admin/mfa/confirm` | `requirePrivilegedIdentity()`                   | Verifies OTP, enables MFA atomically, verifies session, returns 10 recovery codes once.                                |
| `POST /api/admin/mfa/verify`  | `requirePrivilegedIdentity()`                   | Verifies TOTP (anti-replay) or single-use recovery code and sets `sessions.two_factor_verified_at`.                    |
| `POST /api/admin/mfa/reset`   | `requireVerifiedAdminIdentity()` + step-up code | Verified admin only (single lookup; staff & unverified denied). Clears MFA, signs out all sessions, audits atomically. |

Every MFA endpoint enforces same-origin (`isSameOrigin`), strict Zod input
validation, fail-closed Upstash rate limiting (HMAC keys per admin and IP),
`Cache-Control: no-store`, and append-only `admin_audit_log` events without
logging secrets, OTPs, recovery codes, or `otpauth://` URIs.

All other `/api/admin/**` routes call `requireStaffOrAdmin()` or
`requireAdmin()`, which enforce — unconditionally, with no runtime switch:

1. Valid live session (chunked-cookie parity via `readSessionToken`).
2. Enabled `admin_users` row & required role.
3. `session.createdAt > admin.updatedAt`.
4. Session age `< 12 hours`.
5. `admin.twoFactorEnabledAt !== null`.
6. `session.twoFactorVerifiedAt !== null`, `<= now`, `>= session.createdAt`,
   `> admin.updatedAt`, and within the 12-hour verification window. A role
   change, disable, re-enable or delete clears this timestamp through the 0009
   trigger.

## Pages and layout (defence in depth)

- `/admin/mfa` and the four `/api/admin/mfa/*` endpoints run behind
  `requirePrivilegedIdentity()`, the narrowly scoped pre-MFA guard.
- Every other admin page lives under `src/app/admin/(verified)/`, whose
  layout also calls `resolveAdminAccess()` and redirects `mfa_required`
  sessions to `/admin/mfa`. The layout is defence in depth, **not a
  standalone guard**: Next.js does not re-run a shared layout on client-side
  navigation between sibling pages, so a session whose verification is
  cleared mid-visit is not re-checked by the layout.
- The per-page `resolveAdminAccess()` guard and redirect in each
  `(verified)` page (asserted by tests), together with the `/api/admin/**`
  guards, remain the primary protection. Every new admin page must keep its
  own guard.
  The root `src/app/admin/layout.tsx` still renders `/admin/mfa` for
  `mfa_required` sessions with admin navigation hidden.

## Staged rollout

- **Phase A:** Deploy `0008_admin_mfa.sql`, `0009_admin_mfa_hardening.sql`
  and the app to staging. Enforcement is always on; there is no switch.
- **Phase B:** Enroll and verify developer admin account(s) at `/admin/mfa`,
  save recovery codes securely, and test recovery + reset on staging.
- **Phase C:** Confirm unverified sessions receive `403 mfa_required` on
  `/api/admin/**` and are redirected to `/admin/mfa` from admin pages.
- **Phase D:** Obtain explicit owner approval before production enforcement;
  ensure every enabled `admin_users` row is enrolled first (an unenrolled
  admin can still self-enrol at `/admin/mfa`).

## Key rotation runbook

1. Generate the new key: `openssl rand -base64 32`.
2. Store both keys in the password manager, then set, in the Vercel
   environment for production, `TWO_FACTOR_ENCRYPTION_KEY` to the new key and
   `TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS` to the old key. Never put keys in
   files, the repository, `.env` files, logs, or tickets.
3. Deploy. Existing envelopes decrypt through the previous key. On each
   admin's next successful TOTP verify, the envelope is rewritten under the
   new key and a `mfa.secret_reencrypted` audit row is written. Recovery
   codes keep working throughout; their hashes do not depend on the keys.
4. Compute the new key id without putting the key on a command line (shell
   history, process lists). Paste the key at the silent prompt; it is read
   from stdin:

   ```sh
   read -rs MFA_KEY && printf '%s' "$MFA_KEY" | node -e '
     let d = ""; process.stdin.on("data", (c) => (d += c)).on("end", () => {
       const h = require("node:crypto").createHash("sha256");
       console.log(h.update(Buffer.from(d, "base64")).digest("hex").slice(0, 16));
     })'; unset MFA_KEY
   ```

   Then, as the database owner (a role with `BYPASSRLS`, see below) on the
   confirmed target database, list the admin ids still on the old key (ids
   only, never email addresses):
   `select id from public.admin_users where two_factor_enabled_at is not null and split_part(two_factor_secret_encrypted, ':', 2) <> '<newKeyId>';`
   Also confirm no retired v1/v2 envelopes remain:
   `select id from public.admin_users where two_factor_secret_encrypted like 'v1:%' or two_factor_secret_encrypted like 'v2:%';`

5. When both queries return no rows, unset `TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS`
   and redeploy. Keep the previous key configured until then: an envelope
   still under the old key fails TOTP verification (fail-closed) once the
   previous key is gone, and the admin must then use the lost-key runbook.
   Admins who rarely sign in can be prompted, or rotated via the lost-key
   runbook below.

## Lost encryption key runbook

If the current key (and any previous key still needed) is lost, or a previous
key was removed while envelopes remain under it, recovery is per admin:

1. List the affected admin ids (ids only, never email addresses), as the
   database owner with `BYPASSRLS`:
   `select id from public.admin_users where two_factor_enabled_at is not null;`
   (or, when only an old key was lost, the step 4 rotation query). Then run
   the owner-level reset procedure below for each id, on the **confirmed
   target database**.
2. The admin signs in again (Google), enrols at `/admin/mfa`, verifies, and
   saves the new recovery codes.
3. Audit trail: the reset itself is owner SQL and is not recorded by the
   application; each re-enrolment writes `mfa.enroll_started` and
   `mfa.enroll_confirmed` rows. Record the incident (who, when, why) in the
   operations log.

**Where the key lives:** the password manager is the source of truth; the
Vercel environment variables hold the runtime copy. Never in files, the
repository, logs, screenshots, or support tickets.

## Emergency owner-level reset procedure

If an admin loses both authenticator device and recovery codes, a database
owner (never the app runtime role) runs on the **confirmed target database**.
Identify the admin by `admin_users.id` only; do not print or paste email
addresses into queries, tickets or logs.

The role must hold `BYPASSRLS` (or be a superuser; on Supabase, the
`postgres` role). These tables use `FORCE ROW LEVEL SECURITY`, so a role
without it silently matches zero rows and the reset does nothing.

```sql
BEGIN;
DELETE FROM public.admin_two_factor_recovery_codes
WHERE admin_user_id = '<admin_user_uuid>';

UPDATE public.admin_users
SET
  two_factor_secret_encrypted = NULL,
  two_factor_pending_secret_encrypted = NULL,
  two_factor_pending_expires_at = NULL,
  two_factor_enabled_at = NULL,
  two_factor_last_step = NULL,
  updated_at = clock_timestamp()
WHERE id = '<admin_user_uuid>';
-- Expect exactly "UPDATE 1". On "UPDATE 0" (wrong id, or a role without
-- BYPASSRLS), run ROLLBACK and stop.

DELETE FROM public.sessions s
USING public.customers c, public.admin_users a
WHERE a.id = '<admin_user_uuid>'
  AND s.user_id = c.id
  AND (
    (a.customer_id IS NOT NULL AND c.id = a.customer_id)
    OR lower(c.email) = lower(a.email)
  );
-- Only after confirming UPDATE 1 above:
COMMIT;
```

## Rollback

- **Application rollback:** Redeploy the previous build; `0008` and `0009`
  are strictly additive (columns, one table, functions, a trigger) and do
  not change non-MFA code paths. Note that v3 envelopes written by this app
  cannot be read by the pre-0009 app (v2-only), so roll application and
  database back together; with no real enrolments, re-enrolling on staging is
  the documented path.
- **No emergency unlock.** MFA enforcement cannot be disabled at runtime. If
  every admin is locked out, use the owner-level reset procedure above per
  admin, then re-enrol; it replaces the retired "set `ADMIN_MFA_ENFORCED=false`"
  recommendation.
- **Recovery note:** Visual QR rendering is intentionally omitted to avoid
  adding an unapproved dependency; `/admin/mfa` provides both the `otpauth://`
  link and copyable Base32 manual setup key.
