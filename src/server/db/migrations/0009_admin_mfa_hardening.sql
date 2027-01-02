-- 0009_admin_mfa_hardening
--
-- Forward-only hardening of the admin MFA boundary on top of 0008:
--   1. mfa_get_credentials becomes session-bound: the system-actor caller must
--      also present a live session token hash belonging to the target admin's
--      own customer, so one admin's ciphertext cannot be fetched for another.
--   2. mfa_reencrypt_secret rewrites a stored envelope under a rotated
--      TWO_FACTOR_ENCRYPTION_KEY, for that admin's own MFA-verified session,
--      writing its mfa.secret_reencrypted audit row in the same transaction.
--   3. An AFTER UPDATE OR DELETE trigger clears sessions.two_factor_verified_at
--      whenever an admin's role or disabled_at actually changes, or the admin
--      row is deleted, so access changes always force MFA re-verification.
--
-- Migration owner requirement (MFA-003): these SECURITY DEFINER functions
-- (and the trigger function) must be created by a role holding SUPERUSER or
-- BYPASSRLS. With a lesser owner they fail closed under RLS instead of
-- widening mm_app privileges.
--> statement-breakpoint
DROP FUNCTION "public"."mfa_get_credentials"(uuid);--> statement-breakpoint
CREATE FUNCTION "public"."mfa_get_credentials"(p_admin_user_id uuid, p_session_token_hash text)
RETURNS TABLE (
  "two_factor_enabled_at" timestamp with time zone,
  "two_factor_secret_encrypted" text,
  "two_factor_pending_secret_encrypted" text,
  "two_factor_pending_expires_at" timestamp with time zone,
  "two_factor_last_step" bigint,
  "updated_at" timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  admin_row "public"."admin_users"%ROWTYPE;
  session_ok boolean;
BEGIN
  IF current_setting('app.actor', true) IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_session_token_hash IS NULL OR length(p_session_token_hash) = 0 THEN
    RETURN;
  END IF;
  SELECT * INTO admin_row
  FROM "public"."admin_users" a
  WHERE a."id" = p_admin_user_id;
  IF NOT FOUND OR admin_row."disabled_at" IS NOT NULL THEN
    RETURN;
  END IF;
  -- Narrowing: the caller must hold a live session of the customer this admin
  -- row belongs to, created after the admin row last changed. Merely setting
  -- app.actor='system' no longer reaches another admin's ciphertext.
  SELECT EXISTS (
    SELECT 1
    FROM "public"."sessions" s
    INNER JOIN "public"."customers" c ON c."id" = s."user_id"
    WHERE s."session_token_hash" = p_session_token_hash
      AND c."deleted_at" IS NULL
      AND lower(c."email") = lower(admin_row."email")
      AND (admin_row."customer_id" IS NULL OR admin_row."customer_id" = c."id")
      AND s."expires" > clock_timestamp()
      AND s."created_at" > admin_row."updated_at"
  ) INTO session_ok;
  IF session_ok IS NOT TRUE THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    a."two_factor_enabled_at",
    a."two_factor_secret_encrypted",
    a."two_factor_pending_secret_encrypted",
    a."two_factor_pending_expires_at",
    a."two_factor_last_step",
    a."updated_at"
  FROM "public"."admin_users" a
  WHERE a."id" = p_admin_user_id
    AND a."disabled_at" IS NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mfa_get_credentials"(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mfa_get_credentials"(uuid, text) TO mm_app;--> statement-breakpoint
CREATE FUNCTION "public"."mfa_reencrypt_secret"(
  p_admin_user_id uuid,
  p_session_token_hash text,
  p_expected_secret_encrypted text,
  p_replacement_secret_encrypted text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  admin_row "public"."admin_users"%ROWTYPE;
  session_id uuid;
  now_ts timestamp with time zone;
  updated_count integer;
BEGIN
  IF current_setting('app.actor', true) IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_session_token_hash IS NULL
    OR p_expected_secret_encrypted IS NULL
    OR p_replacement_secret_encrypted IS NULL
    OR length(p_expected_secret_encrypted) = 0
    OR length(p_replacement_secret_encrypted) = 0
  THEN
    RETURN false;
  END IF;
  SELECT * INTO admin_row
  FROM "public"."admin_users" a
  WHERE a."id" = p_admin_user_id
  FOR UPDATE;
  IF NOT FOUND
    OR admin_row."disabled_at" IS NOT NULL
    OR admin_row."two_factor_enabled_at" IS NULL
    OR admin_row."two_factor_secret_encrypted" IS DISTINCT FROM p_expected_secret_encrypted
  THEN
    RETURN false;
  END IF;
  now_ts := clock_timestamp();
  -- Only the admin's own freshly MFA-verified session may rotate the envelope.
  SELECT s."id" INTO session_id
  FROM "public"."sessions" s
  INNER JOIN "public"."customers" c ON c."id" = s."user_id"
  WHERE s."session_token_hash" = p_session_token_hash
    AND c."deleted_at" IS NULL
    AND lower(c."email") = lower(admin_row."email")
    AND (admin_row."customer_id" IS NULL OR admin_row."customer_id" = c."id")
    AND s."expires" > now_ts
    AND s."created_at" > admin_row."updated_at"
    AND now_ts - s."created_at" < interval '12 hours'
    AND s."two_factor_verified_at" IS NOT NULL
    AND s."two_factor_verified_at" <= now_ts
    AND s."two_factor_verified_at" >= s."created_at"
    AND s."two_factor_verified_at" > admin_row."updated_at"
    AND now_ts - s."two_factor_verified_at" < interval '12 hours'
  FOR UPDATE OF s;
  IF session_id IS NULL THEN
    RETURN false;
  END IF;
  -- updated_at is intentionally preserved so the verifying session stays live.
  UPDATE "public"."admin_users" a
  SET "two_factor_secret_encrypted" = p_replacement_secret_encrypted
  WHERE a."id" = p_admin_user_id
    AND a."two_factor_secret_encrypted" = p_expected_secret_encrypted
    AND a."two_factor_enabled_at" IS NOT NULL;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 1 THEN
    RETURN false;
  END IF;
  -- Mandatory atomic audit (MFA-001): the row is written in the same
  -- transaction as the envelope swap; no flag can suppress it.
  INSERT INTO "public"."admin_audit_log" (
    "admin_user_id", "actor_role", "action", "entity_type", "entity_id", "changes"
  )
  VALUES (
    admin_row."id",
    admin_row."role",
    'mfa.secret_reencrypted',
    'admin_user',
    admin_row."id",
    jsonb_build_object('reason', 'key_rotation')
  );
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mfa_reencrypt_secret"(uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mfa_reencrypt_secret"(uuid, text, text, text) TO mm_app;--> statement-breakpoint
-- Any change to who an admin is or whether they may act invalidates existing
-- MFA verifications: a role change, disabling or re-enabling (disabled_at
-- changing either way), or deleting the admin row clears
-- two_factor_verified_at on every session of that person, old and new
-- identity alike. No column list on the trigger: UPDATE OF fires only when the
-- column is named in SET, and the comparison below is what matters. It does
-- not depend on updated_at being bumped. SECURITY DEFINER (owner holds
-- BYPASSRLS per MFA-003) so the clear also happens when mm_app performs the
-- UPDATE, which RLS would otherwise block on sessions.
CREATE FUNCTION "public"."admin_access_change_clears_mfa"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  old_customer uuid := OLD."customer_id";
  old_email text := lower(OLD."email");
  new_customer uuid;
  new_email text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."role" IS NOT DISTINCT FROM NEW."role"
      AND OLD."disabled_at" IS NOT DISTINCT FROM NEW."disabled_at"
    THEN
      RETURN NULL;
    END IF;
    new_customer := NEW."customer_id";
    new_email := lower(NEW."email");
  END IF;
  UPDATE "public"."sessions" s
  SET "two_factor_verified_at" = NULL
  FROM "public"."customers" c
  WHERE s."user_id" = c."id"
    AND s."two_factor_verified_at" IS NOT NULL
    AND (
      c."id" = old_customer
      OR lower(c."email") = old_email
      OR c."id" = new_customer
      OR lower(c."email") = new_email
    );
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."admin_access_change_clears_mfa"() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."admin_access_change_clears_mfa"() FROM mm_app;--> statement-breakpoint
CREATE TRIGGER "admin_users_access_change_clears_mfa"
AFTER UPDATE OR DELETE ON "public"."admin_users"
FOR EACH ROW EXECUTE FUNCTION "public"."admin_access_change_clears_mfa"();--> statement-breakpoint-- Supabase Data API roles must not reach the new functions either (MFA-005).
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION "public"."mfa_get_credentials"(uuid, text) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION "public"."mfa_reencrypt_secret"(uuid, text, text, text) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION "public"."admin_access_change_clears_mfa"() FROM %I', r);
    END IF;
  END LOOP;
END
$$;
