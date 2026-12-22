import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  unique,
  uniqueIndex,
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

export const PURCHASE_MODES = ["buy", "quote"] as const;

const adminWrites = (name: string) =>
  pgPolicy(name, {
    for: "all",
    to: mmApp,
    using: actorIs("admin"),
    withCheck: actorIs("admin"),
  });

const slugFormat = (column: AnyPgColumn) =>
  sql`${column} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`;

// Archived rows (active = false) stay readable for staff, admins and jobs.
const activeOrStaff = (active: AnyPgColumn) =>
  sql`(${active} or ${actorIs("staff", "admin", "system")})`;

export const categories = pgTable(
  "categories",
  {
    id: id(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull().unique(),
    description: text("description").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("categories_slug_check", slugFormat(t.slug)),
    nonNegative("categories_sort_order_check", t.sortOrder),
    pgPolicy("categories_visible_select", {
      for: "select",
      to: mmApp,
      using: sql`${t.active} and ${actorIs("public", "guest", "customer")}`,
    }),
    pgPolicy("categories_staff_select", {
      for: "select",
      to: mmApp,
      using: actorIs("staff", "admin", "system"),
    }),
    adminWrites("categories_admin_all"),
  ],
);

export const products = pgTable(
  "products",
  {
    id: id(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    productType: text("product_type").notNull(),
    /**
     * "buy" products have priced sizes and go through checkout; "quote"
     * products never have an active size (guard triggers, migration 0006).
     */
    purchaseMode: text("purchase_mode", { enum: PURCHASE_MODES })
      .notNull()
      .default("buy"),
    imageKeys: text("image_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    /**
     * Whether the storefront may show each size's crossed-out reference
     * price. Off until an admin switches it on; the customer always pays
     * `price_usd_cents` either way (migration 0007).
     */
    compareAtEnabled: boolean("compare_at_enabled").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("products_slug_check", slugFormat(t.slug)),
    check(
      "products_purchase_mode_check",
      sql`${t.purchaseMode} in ('buy', 'quote')`,
    ),
    nonNegative("products_sort_order_check", t.sortOrder),
    index("products_category_sort_idx").on(t.categoryId, t.sortOrder),
    // The categories subquery is itself filtered by categories' RLS, so a
    // product in an archived category is hidden from storefront actors.
    pgPolicy("products_active_select", {
      for: "select",
      to: mmApp,
      using: sql`${t.active} and ${actorIs("public", "guest", "customer")} and exists (select 1 from ${categories} where ${categories.id} = ${t.categoryId})`,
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
    /**
     * Optional crossed-out reference price, always above the price the
     * customer pays. Null means the size has none; the discount percentage
     * is calculated on read and never stored (migration 0007).
     */
    compareAtPriceUsdCents: integer("compare_at_price_usd_cents"),
    currency: currency(),
    /** Option name to display value; never used to calculate a price. */
    attributes: jsonb("attributes")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("product_sizes_product_label_key").on(t.productId, t.label),
    // Target of the templates' composite foreign key.
    unique("product_sizes_product_id_id_key").on(t.productId, t.id),
    check(
      "product_sizes_dimensions_check",
      sql`${t.widthIn} > 0 and ${t.heightIn} > 0`,
    ),
    // $0 is never a valid price; the upper bound matches the Zod validator.
    check(
      "product_sizes_price_check",
      sql`${t.priceUsdCents} between 1 and 1000000`,
    ),
    // Re-checked on every insert and update, so raising the price to or
    // above the reference price is refused for every role.
    check(
      "product_sizes_compare_at_check",
      sql`${t.compareAtPriceUsdCents} is null or (${t.compareAtPriceUsdCents} > ${t.priceUsdCents} and ${t.compareAtPriceUsdCents} <= 1000000)`,
    ),
    nonNegative("product_sizes_sort_order_check", t.sortOrder),
    usdOnly("product_sizes_currency_check", t.currency),
    check(
      "product_sizes_attributes_check",
      sql`jsonb_typeof(${t.attributes}) = 'object'`,
    ),
    pgPolicy("product_sizes_select", {
      for: "select",
      to: mmApp,
      using: sql`${visibleProduct(t.productId)} and ${activeOrStaff(t.active)}`,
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
    /** Null means the template applies to every size of the product. */
    productSizeId: uuid("product_size_id"),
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
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Composite key: a template can only point at a size of its own product.
    foreignKey({
      name: "product_templates_product_size_fk",
      columns: [t.productId, t.productSizeId],
      foreignColumns: [productSizes.productId, productSizes.id],
    }).onDelete("restrict"),
    // A null size is folded to the nil UUID so "every size" templates are
    // unique per label too (NULLs never collide in a plain unique index).
    uniqueIndex("product_templates_product_size_variant_key").on(
      t.productId,
      sql`coalesce(${t.productSizeId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.variantLabel,
    ),
    nonNegative("product_templates_bleed_check", t.bleedPx),
    nonNegative("product_templates_sort_order_check", t.sortOrder),
    check("product_templates_thickness_check", sql`${t.thicknessMm} > 0`),
    // Storefront actors also need the template's size, when it has one, to
    // be visible: product_sizes' RLS hides archived sizes from them.
    pgPolicy("product_templates_select", {
      for: "select",
      to: mmApp,
      using: sql`${visibleProduct(t.productId)} and (${actorIs("staff", "admin", "system")} or (${t.active} and (${t.productSizeId} is null or exists (select 1 from ${productSizes} where ${productSizes.id} = ${t.productSizeId}))))`,
    }),
    adminWrites("product_templates_admin_all"),
  ],
);
