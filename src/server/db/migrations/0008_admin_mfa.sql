CREATE TABLE "admin_two_factor_recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_two_factor_recovery_codes_user_hash_key" UNIQUE("admin_user_id","code_hash"),
	CONSTRAINT "admin_two_factor_recovery_codes_hash_check" CHECK ("admin_two_factor_recovery_codes"."code_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "two_factor_pending_secret_encrypted" text;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "two_factor_pending_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "two_factor_last_step" bigint;--> statement-breakpoint
ALTER TABLE "admin_two_factor_recovery_codes" ADD CONSTRAINT "admin_two_factor_recovery_codes_admin_user_id_admin_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."admin_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_two_factor_recovery_codes_admin_user_id_idx" ON "admin_two_factor_recovery_codes" USING btree ("admin_user_id");--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_two_factor_last_step_check" CHECK ("admin_users"."two_factor_last_step" is null or "admin_users"."two_factor_last_step" >= 0);--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_two_factor_pending_pair_check" CHECK (("admin_users"."two_factor_pending_secret_encrypted" is null) = ("admin_users"."two_factor_pending_expires_at" is null));--> statement-breakpoint
-- Forced RLS and zero direct application-role privileges on recovery codes.
ALTER TABLE "admin_two_factor_recovery_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "admin_two_factor_recovery_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "admin_two_factor_recovery_codes_deny_direct" ON "admin_two_factor_recovery_codes" AS PERMISSIVE FOR ALL TO "mm_app" USING (false) WITH CHECK (false);--> statement-breakpoint
REVOKE ALL ON TABLE "admin_two_factor_recovery_codes" FROM PUBLIC, mm_app;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE "public"."admin_two_factor_recovery_codes" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE "public"."admin_two_factor_recovery_codes" FROM authenticated';
  END IF;
END
$$;--> statement-breakpoint
-- Tighten UPDATE on admin_users to non-MFA columns so mm_app cannot overwrite
-- encrypted secrets, pending enrollment state, enablement, or replay step.
REVOKE UPDATE ON "admin_users" FROM mm_app;--> statement-breakpoint
GRANT UPDATE ("email", "role", "customer_id", "disabled_at", "updated_at") ON "admin_users" TO mm_app;--> statement-breakpoint
-- System-actor-only SECURITY DEFINER helpers for MFA credential lifecycle.
CREATE FUNCTION "public"."mfa_get_credentials"(p_admin_user_id uuid)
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
BEGIN
  IF current_setting('app.actor', true) IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system actor required' USING ERRCODE = 'insufficient_privilege';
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
REVOKE ALL ON FUNCTION "public"."mfa_get_credentials"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mfa_get_credentials"(uuid) TO mm_app;--> statement-breakpoint
CREATE FUNCTION "public"."mfa_set_pending_secret"(
  p_admin_user_id uuid,
  p_secret_encrypted text,
  p_expires_at timestamp with time zone
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  updated_count integer;
BEGIN
  IF current_setting('app.actor', true) IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE "public"."admin_users" a
  SET
    "two_factor_pending_secret_encrypted" = p_secret_encrypted,
    "two_factor_pending_expires_at" = p_expires_at
  WHERE a."id" = p_admin_user_id
    AND a."disabled_at" IS NULL
    AND a."two_factor_enabled_at" IS NULL;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count = 1;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mfa_set_pending_secret"(uuid, text, timestamp with time zone) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mfa_set_pending_secret"(uuid, text, timestamp with time zone) TO mm_app;--> statement-breakpoint
CREATE FUNCTION "public"."mfa_confirm_enrollment"(
  p_admin_user_id uuid,
  p_session_token_hash text,
  p_step bigint,
  p_recovery_hashes text[]
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  admin_row "public"."admin_users"%ROWTYPE;
  session_id uuid;
  verified_at timestamp with time zone;
BEGIN
  IF current_setting('app.actor', true) IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_step IS NULL OR p_step < 0 THEN
    RETURN false;
  END IF;
  SELECT * INTO admin_row
  FROM "public"."admin_users" a
  WHERE a."id" = p_admin_user_id
  FOR UPDATE;
  IF NOT FOUND
    OR admin_row."disabled_at" IS NOT NULL
    OR admin_row."two_factor_enabled_at" IS NOT NULL
    OR admin_row."two_factor_pending_secret_encrypted" IS NULL
    OR admin_row."two_factor_pending_expires_at" IS NULL
    OR admin_row."two_factor_pending_expires_at" <= clock_timestamp()
  THEN
    RETURN false;
  END IF;
  verified_at := clock_timestamp();
  SELECT s."id" INTO session_id
  FROM "public"."sessions" s
  INNER JOIN "public"."customers" c ON c."id" = s."user_id"
  WHERE s."session_token_hash" = p_session_token_hash
    AND c."deleted_at" IS NULL
    AND lower(c."email") = lower(admin_row."email")
    AND (admin_row."customer_id" IS NULL OR admin_row."customer_id" = c."id")
    AND s."expires" > verified_at
    AND s."created_at" > admin_row."updated_at"
    AND verified_at - s."created_at" < interval '12 hours'
  FOR UPDATE OF s;
  IF session_id IS NULL THEN
    RETURN false;
  END IF;
  -- Intentionally preserve admin_users.updated_at so the enrolling session
  -- stays live; unverified sessions remain blocked by missing two_factor_verified_at.
  UPDATE "public"."admin_users" a
  SET
    "two_factor_secret_encrypted" = admin_row."two_factor_pending_secret_encrypted",
    "two_factor_pending_secret_encrypted" = NULL,
    "two_factor_pending_expires_at" = NULL,
    "two_factor_enabled_at" = verified_at,
    "two_factor_last_step" = p_step
  WHERE a."id" = p_admin_user_id;
  DELETE FROM "public"."admin_two_factor_recovery_codes" r
  WHERE r."admin_user_id" = p_admin_user_id;
  IF p_recovery_hashes IS NOT NULL AND array_length(p_recovery_hashes, 1) > 0 THEN
    INSERT INTO "public"."admin_two_factor_recovery_codes" ("admin_user_id", "code_hash")
    SELECT p_admin_user_id, unnest(p_recovery_hashes);
  END IF;
  UPDATE "public"."sessions" s
  SET "two_factor_verified_at" = verified_at
  WHERE s."id" = session_id;
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mfa_confirm_enrollment"(uuid, text, bigint, text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mfa_confirm_enrollment"(uuid, text, bigint, text[]) TO mm_app;--> statement-breakpoint
CREATE FUNCTION "public"."mfa_record_totp_verification"(
  p_admin_user_id uuid,
  p_session_token_hash text,
  p_step bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  admin_row "public"."admin_users"%ROWTYPE;
  session_id uuid;
  verified_at timestamp with time zone;
BEGIN
  IF current_setting('app.actor', true) IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_step IS NULL OR p_step < 0 THEN
    RETURN false;
  END IF;
  SELECT * INTO admin_row
  FROM "public"."admin_users" a
  WHERE a."id" = p_admin_user_id
  FOR UPDATE;
  IF NOT FOUND
    OR admin_row."disabled_at" IS NOT NULL
    OR admin_row."two_factor_enabled_at" IS NULL
    OR (admin_row."two_factor_last_step" IS NOT NULL AND p_step <= admin_row."two_factor_last_step")
  THEN
    RETURN false;
  END IF;
  verified_at := clock_timestamp();
  SELECT s."id" INTO session_id
  FROM "public"."sessions" s
  INNER JOIN "public"."customers" c ON c."id" = s."user_id"
  WHERE s."session_token_hash" = p_session_token_hash
    AND c."deleted_at" IS NULL
    AND lower(c."email") = lower(admin_row."email")
    AND (admin_row."customer_id" IS NULL OR admin_row."customer_id" = c."id")
    AND s."expires" > verified_at
    AND s."created_at" > admin_row."updated_at"
    AND verified_at - s."created_at" < interval '12 hours'
  FOR UPDATE OF s;
  IF session_id IS NULL THEN
    RETURN false;
  END IF;
  UPDATE "public"."admin_users" a
  SET "two_factor_last_step" = p_step
  WHERE a."id" = p_admin_user_id;
  UPDATE "public"."sessions" s
  SET "two_factor_verified_at" = verified_at
  WHERE s."id" = session_id;
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mfa_record_totp_verification"(uuid, text, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mfa_record_totp_verification"(uuid, text, bigint) TO mm_app;--> statement-breakpoint
CREATE FUNCTION "public"."mfa_consume_recovery_code"(
  p_admin_user_id uuid,
  p_session_token_hash text,
  p_code_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  admin_row "public"."admin_users"%ROWTYPE;
  session_id uuid;
  consumed_id uuid;
  verified_at timestamp with time zone;
BEGIN
  IF current_setting('app.actor', true) IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO admin_row
  FROM "public"."admin_users" a
  WHERE a."id" = p_admin_user_id
  FOR UPDATE;
  IF NOT FOUND
    OR admin_row."disabled_at" IS NOT NULL
    OR admin_row."two_factor_enabled_at" IS NULL
  THEN
    RETURN false;
  END IF;
  verified_at := clock_timestamp();
  SELECT s."id" INTO session_id
  FROM "public"."sessions" s
  INNER JOIN "public"."customers" c ON c."id" = s."user_id"
  WHERE s."session_token_hash" = p_session_token_hash
    AND c."deleted_at" IS NULL
    AND lower(c."email") = lower(admin_row."email")
    AND (admin_row."customer_id" IS NULL OR admin_row."customer_id" = c."id")
    AND s."expires" > verified_at
    AND s."created_at" > admin_row."updated_at"
    AND verified_at - s."created_at" < interval '12 hours'
  FOR UPDATE OF s;
  IF session_id IS NULL THEN
    RETURN false;
  END IF;
  UPDATE "public"."admin_two_factor_recovery_codes" r
  SET "used_at" = verified_at
  WHERE r."admin_user_id" = p_admin_user_id
    AND r."code_hash" = p_code_hash
    AND r."used_at" IS NULL
  RETURNING r."id" INTO consumed_id;
  IF consumed_id IS NULL THEN
    RETURN false;
  END IF;
  UPDATE "public"."sessions" s
  SET "two_factor_verified_at" = verified_at
  WHERE s."id" = session_id;
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mfa_consume_recovery_code"(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mfa_consume_recovery_code"(uuid, text, text) TO mm_app;--> statement-breakpoint
CREATE FUNCTION "public"."mfa_reset_account"(p_admin_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  admin_row "public"."admin_users"%ROWTYPE;
BEGIN
  IF current_setting('app.actor', true) IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'system actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO admin_row
  FROM "public"."admin_users" a
  WHERE a."id" = p_admin_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM "public"."admin_two_factor_recovery_codes" r
  WHERE r."admin_user_id" = p_admin_user_id;
  UPDATE "public"."admin_users" a
  SET
    "two_factor_secret_encrypted" = NULL,
    "two_factor_pending_secret_encrypted" = NULL,
    "two_factor_pending_expires_at" = NULL,
    "two_factor_enabled_at" = NULL,
    "two_factor_last_step" = NULL,
    "updated_at" = clock_timestamp()
  WHERE a."id" = p_admin_user_id;
  DELETE FROM "public"."sessions" s
  USING "public"."customers" c
  WHERE s."user_id" = c."id"
    AND (
      (admin_row."customer_id" IS NOT NULL AND c."id" = admin_row."customer_id")
      OR lower(c."email") = lower(admin_row."email")
    );
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."mfa_reset_account"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."mfa_reset_account"(uuid) TO mm_app;