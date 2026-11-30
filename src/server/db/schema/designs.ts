import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";

import { customers } from "./auth";
import { productSizes, productTemplates } from "./catalog";
import { createdAt, id, sha256Hex, updatedAt } from "./columns";
import {
  actorIs,
  currentCustomerId,
  currentGuestSessionHash,
  mmApp,
} from "./rls";

export const designs = pgTable(
  "designs",
  {
    id: id(),
    productSizeId: uuid("product_size_id")
      .notNull()
      .references(() => productSizes.id, { onDelete: "restrict" }),
    productTemplateId: uuid("product_template_id").references(
      () => productTemplates.id,
      { onDelete: "restrict" },
    ),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "restrict",
    }),
    // SHA-256 hex of the guest session cookie, never the cookie itself.
    guestSessionId: text("guest_session_id"),
    originalFileKey: text("original_file_key").notNull(),
    previewFileKey: text("preview_file_key"),
    printFileKey: text("print_file_key"),
    editSettings: jsonb("edit_settings")
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => {
    const owned = sql`(${actorIs("customer")} and ${t.customerId} = ${currentCustomerId})
      or (${actorIs("customer", "guest")} and ${t.customerId} is null
        and ${t.guestSessionId} = ${currentGuestSessionHash})`;
    return [
      check(
        "designs_owner_check",
        sql`${t.customerId} is not null or ${t.guestSessionId} is not null`,
      ),
      check("designs_guest_session_hash_check", sha256Hex(t.guestSessionId)),
      index("designs_customer_id_idx").on(t.customerId),
      index("designs_guest_session_id_idx").on(t.guestSessionId),
      pgPolicy("designs_owner_all", {
        for: "all",
        to: mmApp,
        using: owned,
        withCheck: owned,
      }),
      pgPolicy("designs_staff_select", {
        for: "select",
        to: mmApp,
        using: actorIs("staff", "admin"),
      }),
      pgPolicy("designs_system_all", {
        for: "all",
        to: mmApp,
        using: actorIs("system"),
        withCheck: actorIs("system"),
      }),
    ];
  },
);
