import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import {
  createdAt,
  currency,
  id,
  nonNegative,
  updatedAt,
  usdOnly,
} from "./columns";
import { actorIs, mmApp } from "./rls";

export const edgeMode = pgEnum("edge_mode", ["none", "wrap", "mirror"]);

const adminWrites = (name: string) =>
  pgPolicy(name, {
    for: "all",
    to: mmApp,
    using: actorIs("admin"),
    withCheck: actorIs("admin"),
  });

export const products = pgTable(
  "products",
  {
    id: id(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    productType: text("product_type").notNull(),
    imageKeys: text("image_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    pgPolicy("products_active_select", {
      for: "select",
      to: mmApp,
      using: sql`${t.active} and ${actorIs("public", "guest", "customer")}`,
    }),
    pgPolicy("products_staff_select", {
      for: "select",
      to: mmApp,
      using: actorIs("staff", "admin", "system"),
    }),
    adminWrites("products_admin_all"),
  ],
);

// Sizes and templates are visible exactly when their product is visible to
// the same actor, because the subquery is itself filtered by products' RLS.
const visibleProduct = (productId: AnyPgColumn) =>
  sql`exists (select 1 from ${products} where ${products.id} = ${productId})`;

export const productSizes = pgTable(
  "product_sizes",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    label: text("label").notNull(),
    widthIn: numeric("width_in", {
      precision: 6,
      scale: 2,
      mode: "number",
    }).notNull(),
    heightIn: numeric("height_in", {
      precision: 6,
      scale: 2,
      mode: "number",
    }).notNull(),
    priceUsdCents: integer("price_usd_cents").notNull(),
    currency: currency(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("product_sizes_product_label_key").on(t.productId, t.label),
    check(
      "product_sizes_dimensions_check",
      sql`${t.widthIn} > 0 and ${t.heightIn} > 0`,
    ),
    nonNegative("product_sizes_price_check", t.priceUsdCents),
    usdOnly("product_sizes_currency_check", t.currency),
    pgPolicy("product_sizes_select", {
      for: "select",
      to: mmApp,
      using: visibleProduct(t.productId),
    }),
    adminWrites("product_sizes_admin_all"),
  ],
);

export const productTemplates = pgTable(
  "product_templates",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    variantLabel: text("variant_label").notNull(),
    templateImageKey: text("template_image_key").notNull(),
    printArea: jsonb("print_area").notNull(),
    bleedPx: integer("bleed_px").notNull().default(0),
    edgeMode: edgeMode("edge_mode"),
    thicknessMm: numeric("thickness_mm", {
      precision: 6,
      scale: 2,
      mode: "number",
    }),
    material: text("material"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("product_templates_product_variant_key").on(
      t.productId,
      t.variantLabel,
    ),
    nonNegative("product_templates_bleed_check", t.bleedPx),
    check("product_templates_thickness_check", sql`${t.thicknessMm} > 0`),
    pgPolicy("product_templates_select", {
      for: "select",
      to: mmApp,
      using: visibleProduct(t.productId),
    }),
    adminWrites("product_templates_admin_all"),
  ],
);
