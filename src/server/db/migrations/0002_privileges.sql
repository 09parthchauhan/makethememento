-- Row-level security applies to the table owner too, so a connection that
-- runs as the owner by mistake still cannot bypass the policies.
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "verification_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "admin_users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "addresses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "products" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_sizes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_templates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "designs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "webhook_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_status_history" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_notes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contact_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- mm_app may select, insert and update, but never truncate, alter or own
-- tables. DELETE exists only where rows are meant to be removed.
GRANT USAGE ON SCHEMA public TO mm_app;--> statement-breakpoint
-- admin_users: the two-factor secret is never readable through mm_app.
GRANT SELECT ("id", "email", "role", "customer_id", "two_factor_enabled_at", "disabled_at", "created_at", "updated_at"), INSERT, UPDATE ON "admin_users" TO mm_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "customers", "products", "product_sizes", "product_templates", "payments" TO mm_app;--> statement-breakpoint
-- Totals, owner, email, address and lookup token are fixed when the order is
-- created. Later changes are limited to status and fulfilment details, and
-- order_number, created_at and updated_at come only from their defaults.
GRANT SELECT ON "orders" TO mm_app;--> statement-breakpoint
GRANT INSERT ("id", "guest_lookup_token", "customer_id", "email", "shipping_address", "status", "subtotal_usd_cents", "shipping_usd_cents", "tax_usd_cents", "total_usd_cents", "currency", "canvaschamp_ref", "carrier", "tracking_number") ON "orders" TO mm_app;--> statement-breakpoint
GRANT UPDATE ("status", "canvaschamp_ref", "carrier", "tracking_number", "updated_at") ON "orders" TO mm_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "accounts", "sessions", "verification_tokens", "addresses", "designs" TO mm_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "order_items", "order_status_history", "order_notes" TO mm_app;--> statement-breakpoint
-- Contact messages never carry an order link: the link would let a stranger
-- probe whether an order id exists.
GRANT SELECT ON "contact_messages" TO mm_app;--> statement-breakpoint
GRANT INSERT ("id", "name", "email", "message", "status", "created_at", "updated_at") ON "contact_messages" TO mm_app;--> statement-breakpoint
GRANT UPDATE ("status", "updated_at") ON "contact_messages" TO mm_app;--> statement-breakpoint
-- Webhook events are append-only for the application, which may only mark an
-- event processed. The raw payload is kept for replay but is never readable.
GRANT INSERT ON "webhook_events" TO mm_app;--> statement-breakpoint
GRANT SELECT ("id", "provider", "provider_event_id", "received_at", "processed_at", "created_at"), UPDATE ("processed_at") ON "webhook_events" TO mm_app;--> statement-breakpoint
GRANT USAGE ON SEQUENCE "order_number_seq" TO mm_app;--> statement-breakpoint
-- Supabase's Data API roles get default grants on new objects. Remove them so
-- the Data API cannot reach any table, now or in later migrations. The roles
-- do not exist on plain Postgres, such as in local development and CI.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'anon')
    AND EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  END IF;
END
$$;
