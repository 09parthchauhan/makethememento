import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

const sqlText = readFileSync(
  join(process.cwd(), "src/server/db/migrations/0008_admin_mfa.sql"),
  "utf8",
);

const MFA_FUNCTIONS = [
  "mfa_get_credentials",
  "mfa_set_pending_secret",
  "mfa_confirm_enrollment",
  "mfa_record_totp_verification",
  "mfa_consume_recovery_code",
  "mfa_self_reset_account",
] as const;

describe("0008_admin_mfa.sql static security invariants", () => {
  test("tightens both INSERT and UPDATE on admin_users to non-MFA columns only", () => {
    expect(sqlText).toContain(
      'REVOKE INSERT, UPDATE ON "admin_users" FROM mm_app;',
    );
    expect(sqlText).toContain(
      'GRANT INSERT ("email", "role", "customer_id", "disabled_at") ON "admin_users" TO mm_app;',
    );
    expect(sqlText).toContain(
      'GRANT UPDATE ("email", "role", "customer_id", "disabled_at", "updated_at") ON "admin_users" TO mm_app;',
    );
  });

  test("enforces forced RLS and explicit deny policy on recovery codes", () => {
    expect(sqlText).toContain(
      'ALTER TABLE "admin_two_factor_recovery_codes" FORCE ROW LEVEL SECURITY;',
    );
    expect(sqlText).toContain(
      'CREATE POLICY "admin_two_factor_recovery_codes_deny_direct"',
    );
    expect(sqlText).toContain(
      'REVOKE ALL ON TABLE "admin_two_factor_recovery_codes" FROM PUBLIC, mm_app;',
    );
  });

  test("POST-001: removes p_write_audit suppression and keeps auditing mandatory", () => {
    expect(sqlText).not.toContain("p_write_audit");
    expect(sqlText).not.toContain("mfa_reset_account(");
    for (const action of [
      "mfa.enroll_confirmed",
      "mfa.verify_succeeded",
      "mfa.recovery_used",
      "mfa.reset",
    ]) {
      expect(sqlText).toContain(`'${action}'`);
    }
  });

  test("POST-002: validates 1-D array of exactly 10 unique 64-hex recovery hashes", () => {
    expect(sqlText).toContain(
      "array_ndims(p_recovery_hashes) IS DISTINCT FROM 1",
    );
    expect(sqlText).toContain("cardinality(p_recovery_hashes) <> 10");
    expect(sqlText).toContain(
      "count(DISTINCT h) FROM unnest(p_recovery_hashes)",
    );
    expect(sqlText).toContain("h IS NULL OR h !~ '^[0-9a-f]{64}$'");
  });

  test("POST-003: mfa_self_reset_account rejects staff, disabled admins, and owner method", () => {
    expect(sqlText).toContain("p_method NOT IN ('totp', 'recovery')");
    expect(sqlText).toContain("admin_row.\"role\" <> 'admin'");
    expect(sqlText).toContain('admin_row."disabled_at" IS NOT NULL');
    expect(sqlText).toContain('s."two_factor_verified_at" IS NOT NULL');
  });

  test("hardens all six SECURITY DEFINER functions with search_path, actor gate, and revocations", () => {
    const blocks = sqlText.match(/CREATE FUNCTION[\s\S]*?\$\$;/g) ?? [];
    expect(blocks).toHaveLength(MFA_FUNCTIONS.length);
    for (const fn of MFA_FUNCTIONS) {
      const block = blocks.find((b) => b.includes(`"public"."${fn}"`));
      expect(block, fn).toBeDefined();
      expect(block, fn).toContain("SECURITY DEFINER");
      expect(block, fn).toContain("SET search_path = ''");
      expect(block, fn).toContain(
        "current_setting('app.actor', true) IS DISTINCT FROM 'system'",
      );
      expect(sqlText, `${fn} PUBLIC revoke`).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION "public"\\."${fn}"\\([^)]*\\) FROM PUBLIC;`,
        ),
      );
      expect(sqlText, `${fn} mm_app grant`).toMatch(
        new RegExp(
          `GRANT EXECUTE ON FUNCTION "public"\\."${fn}"\\([^)]*\\) TO mm_app;`,
        ),
      );
      expect(sqlText, `${fn} anon/authenticated revoke`).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION "public"\\."${fn}"\\([^)]*\\) FROM %I`,
        ),
      );
    }
  });
});

const hardeningSql = readFileSync(
  join(process.cwd(), "src/server/db/migrations/0009_admin_mfa_hardening.sql"),
  "utf8",
);

describe("0009_admin_mfa_hardening.sql static security invariants", () => {
  test("narrows mfa_get_credentials behind a live session token hash", () => {
    expect(hardeningSql).toContain(
      'DROP FUNCTION "public"."mfa_get_credentials"(uuid)',
    );
    expect(hardeningSql).toContain(
      '"mfa_get_credentials"(p_admin_user_id uuid, p_session_token_hash text)',
    );
    expect(hardeningSql).toContain(
      "current_setting('app.actor', true) IS DISTINCT FROM 'system'",
    );
  });

  test("re-encryption is system-actor only, SECURITY DEFINER, and audits atomically", () => {
    expect(hardeningSql).toContain(
      'CREATE FUNCTION "public"."mfa_reencrypt_secret"',
    );
    expect(hardeningSql).toContain(
      'REVOKE ALL ON FUNCTION "public"."mfa_reencrypt_secret"(uuid, text, text, text) FROM PUBLIC',
    );
    expect(hardeningSql).toContain("GRANT EXECUTE");
    expect(hardeningSql).toContain("'mfa.secret_reencrypted'");
    expect(hardeningSql).not.toContain("p_write_audit");
  });

  test("role, disable, re-enable and delete clear session MFA verification through a SECURITY DEFINER trigger", () => {
    expect(hardeningSql).toContain(
      'CREATE TRIGGER "admin_users_access_change_clears_mfa"',
    );
    // No column list: UPDATE OF would skip statements that leave a column out.
    expect(hardeningSql).toContain(
      'AFTER UPDATE OR DELETE ON "public"."admin_users"',
    );
    expect(hardeningSql).not.toContain("AFTER UPDATE OF");
    expect(hardeningSql).toContain(
      'OLD."disabled_at" IS NOT DISTINCT FROM NEW."disabled_at"',
    );
    expect(hardeningSql).toContain('"two_factor_verified_at" = NULL');
    for (const role of ["PUBLIC", "mm_app"]) {
      expect(hardeningSql).toContain(
        `REVOKE ALL ON FUNCTION "public"."admin_access_change_clears_mfa"() FROM ${role}`,
      );
    }
    expect(hardeningSql).not.toContain("admin_role_change_clears_mfa");
  });

  test("revokes PUBLIC and the Supabase API roles from the new functions", () => {
    expect(hardeningSql).toContain(
      'REVOKE ALL ON FUNCTION "public"."mfa_get_credentials"(uuid, text) FROM PUBLIC',
    );
    expect(hardeningSql).toContain("anon");
    expect(hardeningSql).toContain("authenticated");
  });
});
