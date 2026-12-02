import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

/** Thrown when the connected role may not run application queries. */
export class DatabaseRoleError extends Error {
  constructor() {
    super("Database role is not permitted.");
    this.name = "DatabaseRoleError";
  }
}

// Inspects the effective role (current_user), which is the one row-level
// security and grants are checked against. USAGE means the role can actually
// use mm_app's privileges and is covered by its policies; plain membership
// without INHERIT is not enough. Superuser and BYPASSRLS are never inherited,
// so they are read from the effective role itself.
const ROLE_CHECK: SQL = sql`select r.rolsuper as superuser, r.rolbypassrls as bypass_rls,
  pg_catalog.pg_has_role(current_user, 'mm_app', 'USAGE') as member
  from pg_catalog.pg_roles r where r.rolname = current_user`;

const roleRows = z
  .array(
    z.strictObject({
      superuser: z.boolean(),
      bypass_rls: z.boolean(),
      member: z.boolean(),
    }),
  )
  .length(1);

type RoleTransaction = { execute(query: SQL): PromiseLike<unknown> };

/**
 * Fails closed unless the effective role is a non-superuser, non-BYPASSRLS
 * role that can use mm_app. Any query error or unexpected result is refused
 * with a safe message that never repeats database output.
 */
export async function assertApplicationRole(
  tx: RoleTransaction,
): Promise<void> {
  let result: unknown;
  try {
    result = await tx.execute(ROLE_CHECK);
  } catch {
    throw new DatabaseRoleError();
  }
  const parsed = roleRows.safeParse(
    Array.isArray(result) ? [...result] : result,
  );
  const role = parsed.success ? parsed.data[0] : undefined;
  if (!role || role.superuser || role.bypass_rls || !role.member) {
    throw new DatabaseRoleError();
  }
}
