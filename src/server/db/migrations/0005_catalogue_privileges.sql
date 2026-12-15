-- Catalogue privileges and the append-only admin audit log. Same pattern as
-- 0002 and 0003: forced RLS on new tables, column-level UPDATE grants
-- (REVOKE first), and no DELETE on any catalogue or audit table. id,
-- created_at, currency and a size's or template's product_id never change.
ALTER TABLE "categories" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "admin_audit_log" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "categories" TO mm_app;--> statement-breakpoint
GRANT UPDATE ("slug", "name", "description", "sort_order", "active", "updated_at") ON "categories" TO mm_app;--> statement-breakpoint
REVOKE UPDATE ON "products" FROM mm_app;--> statement-breakpoint
GRANT UPDATE ("category_id", "slug", "name", "description", "product_type", "image_keys", "active", "sort_order", "updated_at") ON "products" TO mm_app;--> statement-breakpoint
REVOKE UPDATE ON "product_sizes" FROM mm_app;--> statement-breakpoint
GRANT UPDATE ("label", "width_in", "height_in", "price_usd_cents", "attributes", "active", "sort_order", "updated_at") ON "product_sizes" TO mm_app;--> statement-breakpoint
REVOKE UPDATE ON "product_templates" FROM mm_app;--> statement-breakpoint
GRANT UPDATE ("product_size_id", "variant_label", "template_image_key", "print_area", "bleed_px", "edge_mode", "thickness_mm", "material", "active", "sort_order", "updated_at") ON "product_templates" TO mm_app;--> statement-breakpoint
-- The audit log is append-only. id and created_at come only from their
-- defaults, so an entry's identity and time cannot be forged.
GRANT SELECT ON "admin_audit_log" TO mm_app;--> statement-breakpoint
GRANT INSERT ("admin_user_id", "actor_role", "action", "entity_type", "entity_id", "changes") ON "admin_audit_log" TO mm_app;--> statement-breakpoint
-- mm_app has no UPDATE or DELETE grant; this trigger also stops the table
-- owner by mistake. It is statement-level so it fires even when no row
-- matches. There is deliberately no TRUNCATE trigger: the integration test
-- reset truncates as the owner.
CREATE FUNCTION "admin_audit_log_append_only"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_log is append-only: % is not allowed', TG_OP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "admin_audit_log_append_only"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "admin_audit_log_append_only"
  BEFORE UPDATE OR DELETE ON "admin_audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION "admin_audit_log_append_only"();
