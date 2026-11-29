import { sql, type SQL } from "drizzle-orm";
import { pgRole } from "drizzle-orm/pg-core";

import type { DbActor } from "../actor";

/**
 * Least-privilege group role used by the application. It is created by the
 * first migration; login roles for each environment are granted membership
 * by hand and are never stored in the repository.
 */
export const mmApp = pgRole("mm_app").existing();

type ActorKind = DbActor["kind"];

// Each setting is read once per statement through a scalar subquery instead
// of once per row. Settings are written only by `withActor()`.
export function actorIs(...kinds: [ActorKind, ...ActorKind[]]): SQL {
  const list = kinds.map((kind) => `'${kind}'`).join(", ");
  return sql.raw(`(select current_setting('app.actor', true)) in (${list})`);
}

export const currentCustomerId = sql.raw(
  `(select nullif(current_setting('app.customer_id', true), '')::uuid)`,
);
export const currentGuestSessionHash = sql.raw(
  `(select nullif(current_setting('app.guest_session_id', true), ''))`,
);
export const currentGuestTokenHash = sql.raw(
  `(select nullif(current_setting('app.guest_token_hash', true), ''))`,
);
export const currentAdminUserId = sql.raw(
  `(select nullif(current_setting('app.admin_user_id', true), '')::uuid)`,
);
