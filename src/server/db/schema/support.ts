import { sql } from "drizzle-orm";
import {
  index,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";

import { createdAt, id, updatedAt } from "./columns";
import { orders } from "./orders";
import { actorIs, mmApp } from "./rls";

export const contactStatus = pgEnum("contact_status", ["new", "replied"]);

export const contactMessages = pgTable(
  "contact_messages",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    message: text("message").notNull(),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "restrict",
    }),
    status: contactStatus("status").notNull().default("new"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("contact_messages_order_id_idx").on(t.orderId),
    index("contact_messages_status_idx").on(t.status),
    pgPolicy("contact_messages_insert", {
      for: "insert",
      to: mmApp,
      withCheck: sql`${actorIs("public", "guest", "customer", "staff", "admin", "system")}
        and ${t.status} = 'new'`,
    }),
    pgPolicy("contact_messages_staff_select", {
      for: "select",
      to: mmApp,
      using: actorIs("staff", "admin"),
    }),
    pgPolicy("contact_messages_staff_update", {
      for: "update",
      to: mmApp,
      using: actorIs("staff", "admin"),
      withCheck: actorIs("staff", "admin"),
    }),
  ],
);
