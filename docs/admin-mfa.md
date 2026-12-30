# Admin & Staff TOTP MFA

## Overview

Admin and staff accounts require RFC 6238 TOTP Multi-Factor Authentication
(6 digits, 30-second step, HMAC-SHA1, ±1 step skew window, constant-time
comparison, replay protection) implemented with Node's built-in `node:crypto`.
Customer authentication and storefront routes are unchanged.

## Environment variables

- **`TWO_FACTOR_ENCRYPTION_KEY`** (required, server-only): Canonical base64 for
  32 random bytes (`openssl rand -base64 32`). Encrypts TOTP secrets with
  AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`) and HMAC-hashes single-use
  recovery codes. Kept separate from `AUTH_SECRET` so rotating `AUTH_SECRET`
  does not invalidate enrolled authenticators.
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
- Tightens `mm_app` `UPDATE` on `admin_users` to non-MFA columns only
  (`email`, `role`, `customer_id`, `disabled_at`, `updated_at`).
- All MFA credential reads/writes execute through narrow `SECURITY DEFINER`
  functions (`SET search_path = ''`, `REVOKE ALL FROM PUBLIC`,
  `GRANT EXECUTE TO mm_app`), each rejecting any caller where
  `current_setting('app.actor', true)` is not `'system'`.
- `mfa_confirm_enrollment` and `mfa_record_totp_verification` intentionally do
  not bump `admin_users.updated_at` so the enrolling/verifying session remains
  live while unverified sessions remain blocked.
- `mfa_reset_account` clears all MFA state, deletes recovery codes, bumps
  `admin_users.updated_at`, and deletes every session belonging to the account.

## Endpoints & guards

| Route                         | Guard                           | Purpose                                                                                             |
| ----------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------- |
| `POST /api/admin/mfa/enroll`  | `requirePrivilegedIdentity()`   | Creates 15-minute encrypted pending secret (refuses if already enabled).                            |
| `POST /api/admin/mfa/confirm` | `requirePrivilegedIdentity()`   | Verifies OTP, enables MFA atomically, verifies session, returns 10 recovery codes once.             |
| `POST /api/admin/mfa/verify`  | `requirePrivilegedIdentity()`   | Verifies TOTP (anti-replay) or single-use recovery code and sets `sessions.two_factor_verified_at`. |
| `POST /api/admin/mfa/reset`   | `requireAdmin()` + step-up code | Verified admin only (staff & unverified denied). Clears MFA & signs out all sessions.               |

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
