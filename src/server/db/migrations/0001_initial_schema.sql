CREATE TYPE "public"."admin_role" AS ENUM('admin', 'staff');--> statement-breakpoint
CREATE TYPE "public"."edge_mode" AS ENUM('none', 'wrap', 'mirror');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('pending_payment', 'paid', 'sent_to_canvaschamp', 'shipped', 'delivered', 'cancelled', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."payment_provider" AS ENUM('razorpay');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('created', 'authorized', 'captured', 'failed', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."status_actor" AS ENUM('system', 'staff', 'admin');--> statement-breakpoint
CREATE TYPE "public"."contact_status" AS ENUM('new', 'replied');--> statement-breakpoint
CREATE SEQUENCE "public"."order_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 100001 CACHE 1;--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"provider" text NOT NULL,
	"provider_account_id" text NOT NULL,
	"refresh_token" text,
	"access_token" text,
	"expires_at" integer,
	"token_type" text,
	"scope" text,
	"id_token" text,
	"session_state" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_provider_account_key" UNIQUE("provider","provider_account_id")
);
--> statement-breakpoint
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"name" text NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"city" text NOT NULL,
	"state" text NOT NULL,
	"postal_code" text NOT NULL,
	"country" text DEFAULT 'US' NOT NULL,
	"phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "addresses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "admin_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"role" "admin_role" NOT NULL,
	"customer_id" uuid,
	"two_factor_secret_encrypted" text,
	"two_factor_enabled_at" timestamp with time zone,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_users_customer_id_unique" UNIQUE("customer_id")
);
--> statement-breakpoint
ALTER TABLE "admin_users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"phone" text,
	"email_verified" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_token_hash" text NOT NULL,
	"user_id" uuid NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	"two_factor_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_session_token_hash_unique" UNIQUE("session_token_hash"),
	CONSTRAINT "sessions_token_hash_check" CHECK ("sessions"."session_token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "verification_tokens" (
	"identifier" text NOT NULL,
	"token" text NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verification_tokens_identifier_token_pk" PRIMARY KEY("identifier","token")
);
--> statement-breakpoint
ALTER TABLE "verification_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_sizes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"label" text NOT NULL,
	"width_in" numeric(6, 2) NOT NULL,
	"height_in" numeric(6, 2) NOT NULL,
	"price_usd_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_sizes_product_label_key" UNIQUE("product_id","label"),
	CONSTRAINT "product_sizes_dimensions_check" CHECK ("product_sizes"."width_in" > 0 and "product_sizes"."height_in" > 0),
	CONSTRAINT "product_sizes_price_check" CHECK ("product_sizes"."price_usd_cents" >= 0),
	CONSTRAINT "product_sizes_currency_check" CHECK ("product_sizes"."currency" = 'USD')
);
--> statement-breakpoint
ALTER TABLE "product_sizes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_label" text NOT NULL,
	"template_image_key" text NOT NULL,
	"print_area" jsonb NOT NULL,
	"bleed_px" integer DEFAULT 0 NOT NULL,
	"edge_mode" "edge_mode",
	"thickness_mm" numeric(6, 2),
	"material" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_templates_product_variant_key" UNIQUE("product_id","variant_label"),
	CONSTRAINT "product_templates_bleed_check" CHECK ("product_templates"."bleed_px" >= 0),
	CONSTRAINT "product_templates_thickness_check" CHECK ("product_templates"."thickness_mm" > 0)
);
--> statement-breakpoint
ALTER TABLE "product_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"product_type" text NOT NULL,
	"image_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "designs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_size_id" uuid NOT NULL,
	"product_template_id" uuid,
	"customer_id" uuid,
	"guest_session_id" text,
	"original_file_key" text NOT NULL,
	"preview_file_key" text,
	"print_file_key" text,
	"edit_settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designs_owner_check" CHECK ("designs"."customer_id" is not null or "designs"."guest_session_id" is not null),
	CONSTRAINT "designs_guest_session_hash_check" CHECK ("designs"."guest_session_id" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "designs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"design_id" uuid NOT NULL,
	"product_name" text NOT NULL,
	"size_label" text NOT NULL,
	"unit_price_usd_cents" integer NOT NULL,
	"quantity" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_unit_price_check" CHECK ("order_items"."unit_price_usd_cents" >= 0),
	CONSTRAINT "order_items_quantity_check" CHECK ("order_items"."quantity" > 0),
	CONSTRAINT "order_items_currency_check" CHECK ("order_items"."currency" = 'USD')
);
--> statement-breakpoint
ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"author_admin_id" uuid NOT NULL,
	"note" text NOT NULL,
	"status_after" "order_status",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "order_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"from_status" "order_status",
	"to_status" "order_status" NOT NULL,
	"actor_type" "status_actor" NOT NULL,
	"changed_by_admin_id" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_status_history_actor_check" CHECK (("order_status_history"."actor_type" = 'system' and "order_status_history"."changed_by_admin_id" is null)
        or ("order_status_history"."actor_type" <> 'system' and "order_status_history"."changed_by_admin_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "order_status_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_number" text DEFAULT ('MM-' || nextval('order_number_seq')) NOT NULL,
	"guest_lookup_token" text,
	"customer_id" uuid,
	"email" text NOT NULL,
	"shipping_address" jsonb NOT NULL,
	"status" "order_status" DEFAULT 'pending_payment' NOT NULL,
	"subtotal_usd_cents" integer NOT NULL,
	"shipping_usd_cents" integer NOT NULL,
	"tax_usd_cents" integer NOT NULL,
	"total_usd_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"canvaschamp_ref" text,
	"carrier" text,
	"tracking_number" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_order_number_unique" UNIQUE("order_number"),
	CONSTRAINT "orders_guest_lookup_token_unique" UNIQUE("guest_lookup_token"),
	CONSTRAINT "orders_order_number_check" CHECK ("orders"."order_number" ~ '^MM-[0-9]{6,}$'),
	CONSTRAINT "orders_owner_check" CHECK ("orders"."customer_id" is not null or "orders"."guest_lookup_token" is not null),
	CONSTRAINT "orders_guest_lookup_token_hash_check" CHECK ("orders"."guest_lookup_token" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "orders_subtotal_check" CHECK ("orders"."subtotal_usd_cents" >= 0),
	CONSTRAINT "orders_shipping_check" CHECK ("orders"."shipping_usd_cents" >= 0),
	CONSTRAINT "orders_tax_check" CHECK ("orders"."tax_usd_cents" >= 0),
	CONSTRAINT "orders_total_check" CHECK ("orders"."total_usd_cents" = "orders"."subtotal_usd_cents" + "orders"."shipping_usd_cents" + "orders"."tax_usd_cents"),
	CONSTRAINT "orders_currency_check" CHECK ("orders"."currency" = 'USD')
);
--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"provider_order_id" text NOT NULL,
	"provider_payment_id" text,
	"status" "payment_status" DEFAULT 'created' NOT NULL,
	"amount_usd_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"refund_amount_usd_cents" integer,
	"refunded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_provider_payment_id_unique" UNIQUE("provider_payment_id"),
	CONSTRAINT "payments_amount_check" CHECK ("payments"."amount_usd_cents" >= 0),
	CONSTRAINT "payments_refund_check" CHECK ("payments"."refund_amount_usd_cents" >= 0 and "payments"."refund_amount_usd_cents" <= "payments"."amount_usd_cents"),
	CONSTRAINT "payments_currency_check" CHECK ("payments"."currency" = 'USD')
);
--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"provider_event_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_events_provider_event_key" UNIQUE("provider","provider_event_id")
);
--> statement-breakpoint
ALTER TABLE "webhook_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contact_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"message" text NOT NULL,
	"order_id" uuid,
	"status" "contact_status" DEFAULT 'new' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contact_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_customers_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_customers_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_sizes" ADD CONSTRAINT "product_sizes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_templates" ADD CONSTRAINT "product_templates_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_product_size_id_product_sizes_id_fk" FOREIGN KEY ("product_size_id") REFERENCES "public"."product_sizes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_product_template_id_product_templates_id_fk" FOREIGN KEY ("product_template_id") REFERENCES "public"."product_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_design_id_designs_id_fk" FOREIGN KEY ("design_id") REFERENCES "public"."designs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_notes" ADD CONSTRAINT "order_notes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_notes" ADD CONSTRAINT "order_notes_author_admin_id_admin_users_id_fk" FOREIGN KEY ("author_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_changed_by_admin_id_admin_users_id_fk" FOREIGN KEY ("changed_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_messages" ADD CONSTRAINT "contact_messages_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_user_id_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "addresses_customer_id_idx" ON "addresses" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "admin_users_email_lower_key" ON "admin_users" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "customers_email_lower_key" ON "customers" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "designs_customer_id_idx" ON "designs" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "designs_guest_session_id_idx" ON "designs" USING btree ("guest_session_id");--> statement-breakpoint
CREATE INDEX "order_items_order_id_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_design_id_idx" ON "order_items" USING btree ("design_id");--> statement-breakpoint
CREATE INDEX "order_notes_order_id_idx" ON "order_notes" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_status_history_order_id_idx" ON "order_status_history" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "orders_customer_id_idx" ON "orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "orders_status_created_at_idx" ON "orders" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "orders_email_lower_idx" ON "orders" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "payments_order_id_idx" ON "payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "payments_provider_order_id_idx" ON "payments" USING btree ("provider_order_id");--> statement-breakpoint
CREATE INDEX "webhook_events_received_at_idx" ON "webhook_events" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "contact_messages_order_id_idx" ON "contact_messages" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "contact_messages_status_idx" ON "contact_messages" USING btree ("status");--> statement-breakpoint
CREATE POLICY "accounts_system_all" ON "accounts" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "addresses_owner_all" ON "addresses" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('customer') and "addresses"."customer_id" = (select nullif(current_setting('app.customer_id', true), '')::uuid)) WITH CHECK ((select current_setting('app.actor', true)) in ('customer') and "addresses"."customer_id" = (select nullif(current_setting('app.customer_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "addresses_staff_select" ON "addresses" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin'));--> statement-breakpoint
CREATE POLICY "addresses_system_all" ON "addresses" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "admin_users_self_select" ON "admin_users" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff') and "admin_users"."id" = (select nullif(current_setting('app.admin_user_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "admin_users_system_select" ON "admin_users" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "admin_users_admin_all" ON "admin_users" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('admin')) WITH CHECK ((select current_setting('app.actor', true)) in ('admin'));--> statement-breakpoint
CREATE POLICY "customers_owner_select" ON "customers" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('customer') and "customers"."id" = (select nullif(current_setting('app.customer_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "customers_staff_select" ON "customers" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin'));--> statement-breakpoint
CREATE POLICY "customers_system_all" ON "customers" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "sessions_system_all" ON "sessions" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "verification_tokens_system_all" ON "verification_tokens" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "product_sizes_select" ON "product_sizes" AS PERMISSIVE FOR SELECT TO "mm_app" USING (exists (select 1 from "products" where "products"."id" = "product_sizes"."product_id"));--> statement-breakpoint
CREATE POLICY "product_sizes_admin_all" ON "product_sizes" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('admin')) WITH CHECK ((select current_setting('app.actor', true)) in ('admin'));--> statement-breakpoint
CREATE POLICY "product_templates_select" ON "product_templates" AS PERMISSIVE FOR SELECT TO "mm_app" USING (exists (select 1 from "products" where "products"."id" = "product_templates"."product_id"));--> statement-breakpoint
CREATE POLICY "product_templates_admin_all" ON "product_templates" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('admin')) WITH CHECK ((select current_setting('app.actor', true)) in ('admin'));--> statement-breakpoint
CREATE POLICY "products_active_select" ON "products" AS PERMISSIVE FOR SELECT TO "mm_app" USING ("products"."active" and (select current_setting('app.actor', true)) in ('public', 'guest', 'customer'));--> statement-breakpoint
CREATE POLICY "products_staff_select" ON "products" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin', 'system'));--> statement-breakpoint
CREATE POLICY "products_admin_all" ON "products" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('admin')) WITH CHECK ((select current_setting('app.actor', true)) in ('admin'));--> statement-breakpoint
CREATE POLICY "designs_owner_all" ON "designs" AS PERMISSIVE FOR ALL TO "mm_app" USING (((select current_setting('app.actor', true)) in ('customer') and "designs"."customer_id" = (select nullif(current_setting('app.customer_id', true), '')::uuid))
      or ((select current_setting('app.actor', true)) in ('customer', 'guest') and "designs"."customer_id" is null
        and "designs"."guest_session_id" = (select nullif(current_setting('app.guest_session_id', true), '')))) WITH CHECK (((select current_setting('app.actor', true)) in ('customer') and "designs"."customer_id" = (select nullif(current_setting('app.customer_id', true), '')::uuid))
      or ((select current_setting('app.actor', true)) in ('customer', 'guest') and "designs"."customer_id" is null
        and "designs"."guest_session_id" = (select nullif(current_setting('app.guest_session_id', true), ''))));--> statement-breakpoint
CREATE POLICY "designs_staff_select" ON "designs" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin'));--> statement-breakpoint
CREATE POLICY "designs_system_all" ON "designs" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "order_items_select" ON "order_items" AS PERMISSIVE FOR SELECT TO "mm_app" USING (exists (select 1 from "orders" where "orders"."id" = "order_items"."order_id"));--> statement-breakpoint
CREATE POLICY "order_items_owner_insert" ON "order_items" AS PERMISSIVE FOR INSERT TO "mm_app" WITH CHECK ((select current_setting('app.actor', true)) in ('customer', 'guest')
        and exists (select 1 from "orders"
          where "orders"."id" = "order_items"."order_id" and "orders"."status" = 'pending_payment')
        and exists (select 1 from "designs" where "designs"."id" = "order_items"."design_id"));--> statement-breakpoint
CREATE POLICY "order_items_system_insert" ON "order_items" AS PERMISSIVE FOR INSERT TO "mm_app" WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "order_notes_select" ON "order_notes" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin', 'system'));--> statement-breakpoint
CREATE POLICY "order_notes_staff_insert" ON "order_notes" AS PERMISSIVE FOR INSERT TO "mm_app" WITH CHECK ((select current_setting('app.actor', true)) in ('staff', 'admin') and "order_notes"."author_admin_id" = (select nullif(current_setting('app.admin_user_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "order_notes_system_insert" ON "order_notes" AS PERMISSIVE FOR INSERT TO "mm_app" WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "order_status_history_select" ON "order_status_history" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin', 'system'));--> statement-breakpoint
CREATE POLICY "order_status_history_staff_insert" ON "order_status_history" AS PERMISSIVE FOR INSERT TO "mm_app" WITH CHECK ("order_status_history"."changed_by_admin_id" = (select nullif(current_setting('app.admin_user_id', true), '')::uuid)
        and (((select current_setting('app.actor', true)) in ('staff') and "order_status_history"."actor_type" = 'staff')
          or ((select current_setting('app.actor', true)) in ('admin') and "order_status_history"."actor_type" = 'admin')));--> statement-breakpoint
CREATE POLICY "order_status_history_system_insert" ON "order_status_history" AS PERMISSIVE FOR INSERT TO "mm_app" WITH CHECK ((select current_setting('app.actor', true)) in ('system') and "order_status_history"."actor_type" = 'system');--> statement-breakpoint
CREATE POLICY "orders_owner_select" ON "orders" AS PERMISSIVE FOR SELECT TO "mm_app" USING (((select current_setting('app.actor', true)) in ('customer') and "orders"."customer_id" = (select nullif(current_setting('app.customer_id', true), '')::uuid))
      or ((select current_setting('app.actor', true)) in ('customer', 'guest') and "orders"."customer_id" is null
        and "orders"."guest_lookup_token" = (select nullif(current_setting('app.guest_token_hash', true), ''))));--> statement-breakpoint
CREATE POLICY "orders_owner_insert" ON "orders" AS PERMISSIVE FOR INSERT TO "mm_app" WITH CHECK ((((select current_setting('app.actor', true)) in ('customer') and "orders"."customer_id" = (select nullif(current_setting('app.customer_id', true), '')::uuid))
      or ((select current_setting('app.actor', true)) in ('customer', 'guest') and "orders"."customer_id" is null
        and "orders"."guest_lookup_token" = (select nullif(current_setting('app.guest_token_hash', true), '')))) and "orders"."status" = 'pending_payment');--> statement-breakpoint
CREATE POLICY "orders_staff_select" ON "orders" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin'));--> statement-breakpoint
CREATE POLICY "orders_staff_update" ON "orders" AS PERMISSIVE FOR UPDATE TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin')) WITH CHECK ((select current_setting('app.actor', true)) in ('staff', 'admin'));--> statement-breakpoint
CREATE POLICY "orders_system_all" ON "orders" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "payments_staff_select" ON "payments" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin'));--> statement-breakpoint
CREATE POLICY "payments_system_all" ON "payments" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "webhook_events_system_all" ON "webhook_events" AS PERMISSIVE FOR ALL TO "mm_app" USING ((select current_setting('app.actor', true)) in ('system')) WITH CHECK ((select current_setting('app.actor', true)) in ('system'));--> statement-breakpoint
CREATE POLICY "contact_messages_insert" ON "contact_messages" AS PERMISSIVE FOR INSERT TO "mm_app" WITH CHECK ((select current_setting('app.actor', true)) in ('public', 'guest', 'customer', 'staff', 'admin', 'system')
        and "contact_messages"."status" = 'new');--> statement-breakpoint
CREATE POLICY "contact_messages_staff_select" ON "contact_messages" AS PERMISSIVE FOR SELECT TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin'));--> statement-breakpoint
CREATE POLICY "contact_messages_staff_update" ON "contact_messages" AS PERMISSIVE FOR UPDATE TO "mm_app" USING ((select current_setting('app.actor', true)) in ('staff', 'admin')) WITH CHECK ((select current_setting('app.actor', true)) in ('staff', 'admin'));