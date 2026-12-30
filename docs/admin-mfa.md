# Admin & Staff TOTP MFA

## Overview

Admin and staff accounts require RFC 6238 TOTP Multi-Factor Authentication
(6 digits, 30-second step, HMAC-SHA1, ±1 step skew window, constant-time
comparison, replay protection) implemented with Node's built-in `node:crypto`.
Customer authentication and storefront routes are unchanged.

## Environment variables

- **`TWO_FACTOR_ENCRYPTION_KEY`** (required, server-only): Canonical base64 for
  32 random bytes (`openssl rand -base64 32`). Encrypts TOTP secrets with
  AES-256-GCM (`v2:<iv>:<tag>:<ciphertext>`, AAD bound to `mm:mfa-totp:v2:<adminUserId>`)
  and HMAC-hashes single-use recovery codes. Kept separate from `AUTH_SECRET` so
  rotating `AUTH_SECRET` does not invalidate enrolled authenticators.
- **`TWO_FACTOR_ALLOW_LEGACY_V1`** (optional, server-only): Defaults to **`false`**
  (strict `v2` AAD-bound only). Accepts only `""`, `"true"`, or `"false"`; any
  other value fails startup. Enable `true` ONLY during a controlled migration
  window if pre-existing `v1` (non-AAD) rows exist:
  1. Confirm whether any `admin_users.two_factor_secret_encrypted` row starts
     with `v1:` (owner SQL: `select id from admin_users where two_factor_secret_encrypted like 'v1:%'`).
  2. If none exist (expected for fresh deployments), keep `TWO_FACTOR_ALLOW_LEGACY_V1` unset.
  3. If `v1` rows exist, set `TWO_FACTOR_ALLOW_LEGACY_V1=true`, have each affected
     admin self-reset & re-enroll (writes `v2` automatically) or re-encrypt with
     the same key using an owner-run script, confirm `0` `v1:` rows remain, and
     immediately unset `TWO_FACTOR_ALLOW_LEGACY_V1`. `v2` ciphertexts can never be
     downgraded to `v1`.
- **`ADMIN_MFA_ENFORCED`** (optional, server-only): Defaults to enforced
  (`true`) when unset or empty. Accepts only `""`, `"true"`, or `"false"`;
  any other value fails startup. Only explicit `"false"` disables enforcement
  during Phase A staging rollout. Never controllable from request data.

## Database security & migration (`0008_admin_mfa.sql`)

- Forward-only additive migration preserving `0000`–`0007`.
- Adds `two_factor_pending_secret_encrypted`, `two_factor_pending_expires_at`,
  and `two_factor_last_step` on `admin_users` with consistency check
  constraints.
- Adds `admin_two_factor_recovery_codes` with `FORCE ROW LEVEL SECURITY` and
  zero direct `mm_app` privileges.
- Tightens both `INSERT` and `UPDATE` on `admin_users` to non-MFA columns only:
  `INSERT` allows `("email", "role", "customer_id", "disabled_at")` and
  `UPDATE` allows `("email", "role", "customer_id", "disabled_at", "updated_at")`.
- All MFA credential reads/writes execute through narrow `SECURITY DEFINER`
  functions (`SET search_path = ''`, `REVOKE ALL FROM PUBLIC`, explicit
  `REVOKE ALL` from `anon`/`authenticated` when present, `GRANT EXECUTE TO mm_app`),
  each rejecting any caller where `current_setting('app.actor', true)` is not
  `'system'`.
- **Migration owner requirement (MFA-003):** `admin_users`, `sessions`,
  `customers`, `admin_audit_log`, and `admin_two_factor_recovery_codes` all
  enforce `FORCE ROW LEVEL SECURITY`. The migration owner creating the
  `SECURITY DEFINER` functions must hold `SUPERUSER` or `BYPASSRLS` (verified
  on PostgreSQL 17 CI and Supabase staging before rollout).
- **Mandatory atomic auditing (MFA-001, POST-001):** `mfa_confirm_enrollment`,
  `mfa_record_totp_verification`, `mfa_consume_recovery_code`, and
  `mfa_self_reset_account` ALWAYS write their `admin_audit_log` rows inside the
  exact same transaction as the state mutation. No `p_write_audit` suppression
  flag exists. If audit insertion fails during enrollment confirmation, the
  transaction rolls back cleanly so no account is enabled without receiving its
  one-time recovery codes.
- **Exact recovery-code validation (POST-002):** `mfa_confirm_enrollment`
  requires a 1-D array (`array_ndims = 1`) of exactly 10 (`cardinality = 10`)
  unique, non-null, 64-character lowercase hex hashes before enabling MFA.
- **Reset authorization boundary (POST-003):** `mfa_self_reset_account` rejects
  staff accounts, disabled accounts, unverified sessions, cross-account sessions,
  and any method other than `'totp'` or `'recovery'`. Emergency `'owner'` resets
  are NOT exposed to `mm_app` — use the owner SQL runbook below.
- `mfa_confirm_enrollment` and `mfa_record_totp_verification` intentionally do
  not bump `admin_users.updated_at` so the enrolling/verifying session remains
  live while unverified sessions remain blocked.
- **Operational notes:** Keep NTP clock sync enabled across app and DB hosts
  (TOTP checks use `Date.now()` ±1 step; DB expiry/timestamps use
  `clock_timestamp()`). On non-Vercel hosts, ensure the reverse proxy sets a
  trusted `x-forwarded-for` / `x-real-ip` header so IP-based rate limiting does
  not collapse callers into the shared `"unknown"` bucket. The `app.actor = 'system'`
  trust boundary matches the existing `withDbActor` RLS architecture.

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

All other `/api/admin/**` routes continue to call `requireStaffOrAdmin()` or
`requireAdmin()`, which enforce:

1. Valid live session (chunked-cookie parity via `readSessionToken`).
2. Enabled `admin_users` row & required role.
3. `session.createdAt > admin.updatedAt`.
4. Session age `< 12 hours`.
5. `admin.twoFactorEnabledAt !== null`.
6. `session.twoFactorVerifiedAt !== null`, `<= now`, `>= session.createdAt`,
   `> admin.updatedAt`, and within the 12-hour verification window.

## Staged rollout

- **Phase A:** Deploy `0008_admin_mfa.sql` and app with
  `ADMIN_MFA_ENFORCED=false` on staging only.
- **Phase B:** Enroll and verify developer admin account(s) at `/admin/mfa`,
  save recovery codes securely, and test recovery + reset on staging.
- **Phase C:** Set `ADMIN_MFA_ENFORCED=true` (or unset) on staging; confirm
  unverified sessions receive `403 mfa_required` and redirect to `/admin/mfa`.
- **Phase D:** Obtain explicit owner approval before production enforcement;
  ensure every enabled `admin_users` row is enrolled first.

## Emergency owner-level reset procedure

If an admin loses both authenticator device and recovery codes, a database
owner (never the app runtime role) runs on the **confirmed target database**:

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

DELETE FROM public.sessions s
USING public.customers c, public.admin_users a
WHERE a.id = '<admin_user_uuid>'
  AND s.user_id = c.id
  AND (
    (a.customer_id IS NOT NULL AND c.id = a.customer_id)
    OR lower(c.email) = lower(a.email)
  );
COMMIT;
```

## Rollback

- **Application rollback:** Redeploy previous build; `0008_admin_mfa.sql` is
  strictly additive for existing columns/rows (if reverting past `0008`, note
  `mm_app` UPDATE on `admin_users` remains restricted to non-MFA columns, which
  matches existing non-MFA code).
- **Emergency unlock during rollout:** Set `ADMIN_MFA_ENFORCED=false` on the
  server host temporarily (requires host access; never expose to clients).
- **Recovery note:** Visual QR rendering is intentionally omitted to avoid
  adding an unapproved dependency; `/admin/mfa` provides both the `otpauth://`
  link and copyable Base32 manual setup key.
